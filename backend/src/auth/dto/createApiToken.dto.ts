import { plainToClass } from "class-transformer";
import {
  ArrayNotEmpty,
  IsArray,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  Length,
} from "class-validator";
import { VALID_SCOPES } from "src/auth/apiToken.service";

export class CreateApiTokenDTO {
  @IsString()
  @Length(1, 64)
  name: string;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(VALID_SCOPES, { each: true })
  scopes?: string[];

  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  from(partial: Partial<CreateApiTokenDTO>) {
    return plainToClass(CreateApiTokenDTO, partial, {
      excludeExtraneousValues: false,
    });
  }
}
