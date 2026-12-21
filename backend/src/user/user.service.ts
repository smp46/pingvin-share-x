import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import * as argon from "argon2";
import * as crypto from "crypto";
import { Entry } from "ldapts";
import { I18nService } from "nestjs-i18n";
import { AuthSignInDTO } from "src/auth/dto/authSignIn.dto";
import { LdapService } from "src/auth/ldap.service";
import { EmailService } from "src/email/email.service";
import {
  PrismaClientKnownRequestError,
  PrismaService,
} from "src/prisma/prisma.service";
import { inspect } from "util";
import { ConfigService } from "../config/config.service";
import { FileService } from "../file/file.service";
import { User } from "@prisma/client";
import { CreateUserDTO } from "./dto/createUser.dto";
import { UpdateUserDto } from "./dto/updateUser.dto";

@Injectable()
export class UserSevice {
  private readonly logger = new Logger(UserSevice.name);

  constructor(
    private prisma: PrismaService,
    private emailService: EmailService,
    private fileService: FileService,
    private configService: ConfigService,
    private readonly i18n: I18nService,
    private readonly ldapService: LdapService,
  ) {}

  async list() {
    return await this.prisma.user.findMany({ orderBy: { createdAt: "asc" } });
  }

  async get(id: string) {
    return await this.prisma.user.findUnique({ where: { id } });
  }

  async create(dto: CreateUserDTO) {
    let hash: string;
    let randomPassword: string;

    if (
      typeof dto.password === "string" &&
      !(await this.enforcePasswordPolicy(dto.password))
    ) {
      throw new BadRequestException(this.i18n.t("auth.passwordPolicyNotMet"));
    }

    // The password can be undefined if the user is invited by an admin
    if (!dto.password) {
      randomPassword = crypto.randomUUID();
      hash = await argon.hash(randomPassword);
    } else {
      hash = await argon.hash(dto.password);
    }

    let user: User;
    try {
      user = await this.prisma.user.create({
        data: {
          ...dto,
          displayName: dto.displayName?.trim() || null,
          password: hash,
        },
      });
    } catch (e) {
      if (e instanceof PrismaClientKnownRequestError) {
        if (e.code == "P2002") {
          const duplicatedField: string = e.meta.target[0];
          throw new BadRequestException(
            this.i18n.t("auth.userAlreadyExists", {
              args: { field: duplicatedField },
            }),
          );
        }
      }
      throw e;
    }

    if (randomPassword) {
      // Send the e-mail outside of a transaction, so a slow mail server does
      // not keep one open. If sending fails, the user is kept and the error is
      // reported: the invitation may have arrived anyway, so the admin decides
      await this.emailService.sendInviteEmail(
        dto.email,
        randomPassword,
        user.displayName || user.username,
      );
    }

    return user;
  }

  async update(id: string, user: UpdateUserDto) {
    if (
      typeof user.email === "string" &&
      this.configService.get("ldap.enabled")
    ) {
      const target = await this.prisma.user.findUnique({
        where: { id },
        select: { email: true, ldapDN: true },
      });
      if (target?.ldapDN && user.email !== target.email) {
        let entry: Entry | null;
        try {
          entry = await this.ldapService.getEntryByDn(target.ldapDN);
        } catch {
          throw new BadRequestException(
            this.i18n.t("auth.ldapEmailLookupFailed"),
          );
        }
        if (entry && this.getLdapEntryEmail(entry)) {
          throw new BadRequestException(this.i18n.t("auth.ldapEmailManaged"));
        }
      }
    }

    try {
      if (
        typeof user.password === "string" &&
        !(await this.enforcePasswordPolicy(user.password))
      ) {
        throw new BadRequestException(this.i18n.t("auth.passwordPolicyNotMet"));
      }

      const hash = user.password && (await argon.hash(user.password));
      const { displayName, isActivated, ...rest } = user;

      if (hash) {
        await this.prisma.refreshToken.deleteMany({
          where: { userId: id },
        });
      }

      return await this.prisma.user.update({
        where: { id },
        data: {
          ...rest,
          ...(displayName !== undefined && {
            displayName: displayName?.trim() || null,
          }),
          ...(isActivated === true && {
            isActivated: true,
            activationToken: null,
            activationTokenExpiresAt: null,
          }),
          password: hash,
        },
      });
    } catch (e) {
      if (e instanceof PrismaClientKnownRequestError) {
        if (e.code == "P2002") {
          const duplicatedField: string = e.meta.target[0];
          throw new BadRequestException(
            this.i18n.t("auth.userAlreadyExists", {
              args: { field: duplicatedField },
            }),
          );
        }
      }
    }
  }

  async delete(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: { shares: true },
    });
    if (!user) throw new BadRequestException(this.i18n.t("auth.userNotFound"));

    if (user.isAdmin) {
      const userCount = await this.prisma.user.count({
        where: { isAdmin: true },
      });

      if (userCount === 1) {
        throw new BadRequestException(
          this.i18n.t("auth.cannotDeleteLastAdmin"),
        );
      }
    }

    await Promise.all(
      user.shares.map((share) => this.fileService.deleteAllFiles(share.id)),
    );

    return await this.prisma.user.delete({ where: { id } });
  }

  private getLdapEntryEmail(entry: Entry): string | null {
    const fieldNameEmail = this.configService.get("ldap.fieldNameEmail");
    if (fieldNameEmail in entry) {
      const value = Array.isArray(entry[fieldNameEmail])
        ? entry[fieldNameEmail][0]
        : entry[fieldNameEmail];
      if (value) {
        return value.toString();
      }
    } else {
      this.logger.warn(
        `Trying to create/update a ldap user but the email field ${fieldNameEmail} is not present.`,
      );
    }
    return null;
  }

  async findOrCreateFromLDAP(
    providedCredentials: AuthSignInDTO,
    ldapEntry: Entry,
  ) {
    const fieldNameMemberOf = this.configService.get("ldap.fieldNameMemberOf");
    const fieldNameDisplayName = this.configService.get(
      "ldap.fieldNameDisplayName",
    );

    let isAdmin = false;
    if (fieldNameMemberOf in ldapEntry) {
      const adminGroup = this.configService.get("ldap.adminGroups");
      const entryGroups = Array.isArray(ldapEntry[fieldNameMemberOf])
        ? ldapEntry[fieldNameMemberOf]
        : [ldapEntry[fieldNameMemberOf]];
      isAdmin = entryGroups.includes(adminGroup) ?? false;
    } else {
      this.logger.warn(
        `Trying to create/update a ldap user but the member field ${fieldNameMemberOf} is not present.`,
      );
    }

    const userEmail = this.getLdapEntryEmail(ldapEntry);

    let userDisplayName: string | null = null;
    if (fieldNameDisplayName in ldapEntry) {
      const value = Array.isArray(ldapEntry[fieldNameDisplayName])
        ? ldapEntry[fieldNameDisplayName][0]
        : ldapEntry[fieldNameDisplayName];
      if (value && value.toString().match(/^[\p{L} ,.'-]*$/u)) {
        userDisplayName = value.toString();
      }
    }

    const randomId = crypto.randomUUID();
    const placeholderUsername = `ldap_user_${randomId}`;
    const placeholderEMail = `${randomId}@ldap.local`;

    try {
      const user = await this.prisma.user.upsert({
        create: {
          displayName: userDisplayName ?? null,
          username: providedCredentials.username ?? placeholderUsername,
          email: userEmail ?? placeholderEMail,
          password: await argon.hash(crypto.randomUUID()),

          isAdmin,
          ldapDN: ldapEntry.dn,
        },
        update: {
          isAdmin,
          ldapDN: ldapEntry.dn,
        },
        where: {
          ldapDN: ldapEntry.dn,
        },
      });

      if (user.username === placeholderUsername) {
        /* Give the user a human readable name if the user has been created with a placeholder username */
        await this.prisma.user
          .update({
            where: {
              id: user.id,
            },
            data: {
              username: `user_${user.id}`,
            },
          })
          .then((newUser) => {
            user.username = newUser.username;
          })
          .catch((error) => {
            this.logger.warn(
              `Failed to update users ${user.id} placeholder username: ${inspect(error)}`,
            );
          });
      }

      if (userEmail && userEmail !== user.email) {
        /* Sync users email if it has changed */
        await this.prisma.user
          .update({
            where: {
              id: user.id,
            },
            data: {
              email: userEmail,
            },
          })
          .then((newUser) => {
            this.logger.log(
              `Updated users ${user.id} email from ldap from ${user.email} to ${userEmail}.`,
            );
            user.email = newUser.email;
          })
          .catch((error) => {
            this.logger.error(
              `Failed to update users ${user.id} email to ${userEmail}: ${inspect(error)}`,
            );
          });
      }

      return user;
    } catch (e) {
      if (e instanceof PrismaClientKnownRequestError) {
        if (e.code == "P2002") {
          const duplicatedField: string = e.meta.target[0];
          throw new BadRequestException(
            this.i18n.t("auth.userAlreadyExists", {
              args: { field: duplicatedField },
            }),
          );
        }
      }
    }
  }

  async enforcePasswordPolicy(password: string): Promise<boolean> {
    const isCustom = this.configService.get("security.customPasswordPolicy");
    const minLength = isCustom
      ? this.configService.get("security.minLength")
      : 8;

    if (password.length < minLength) return false;

    if (!isCustom) return true;

    const requireUppercase = this.configService.get(
      "security.requireUppercase",
    );
    const requireLowercase = this.configService.get(
      "security.requireLowercase",
    );
    const requireNumber = this.configService.get("security.requireNumber");
    const requireSpecialCharacter = this.configService.get(
      "security.requireSpecialCharacter",
    );

    if (
      password.length < minLength ||
      (!password.match(/[A-Z]/) && requireUppercase) ||
      (!password.match(/[a-z]/) && requireLowercase) ||
      (!password.match(/[0-9]/) && requireNumber) ||
      (!password.match(/[^A-Za-z0-9]/) && requireSpecialCharacter)
    ) {
      return false;
    }

    return true;
  }
}
