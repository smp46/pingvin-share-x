import {
  Alert,
  Anchor,
  AppShell,
  Badge,
  Box,
  Button,
  Container,
  Group,
  Stack,
  Text,
  Title,
  useMantineTheme,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";

import { useRouter } from "next/router";
import { useEffect, useState } from "react";
import { TbInfoCircle } from "react-icons/tb";
import { FormattedMessage } from "react-intl";
import Meta from "../../../components/Meta";
import AdminConfigInput from "../../../components/admin/configuration/AdminConfigInput";
import ConfigurationHeader from "../../../components/admin/configuration/ConfigurationHeader";
import ConfigurationNavBar from "../../../components/admin/configuration/ConfigurationNavBar";
import LogoConfigInput from "../../../components/admin/configuration/LogoConfigInput";
import TestEmailButton from "../../../components/admin/configuration/TestEmailButton";
import TestRedisButton from "../../../components/admin/configuration/TestRedisButton";
import CenterLoader from "../../../components/core/CenterLoader";
import useConfig from "../../../hooks/config.hook";
import useTranslate from "../../../hooks/useTranslate.hook";
import { AnalyticsPreviewButton } from "../../../components/admin/AnalyticsConsentCard";
import analyticsService, {
  AnalyticsStatus,
} from "../../../services/analytics.service";
import configService from "../../../services/config.service";
import { AdminConfig, UpdateConfig } from "../../../types/config.type";
import { camelToKebab } from "../../../utils/string.util";
import toast from "../../../utils/toast.util";

const categories = [
  "General",
  "Appearance",
  "Security",
  "Email",
  "Share",
  "SMTP",
  "OAuth",
  "LDAP",
  "S3",
  "Legal",
  "Cache",
];

export default function AppShellDemo() {
  const theme = useMantineTheme();
  const router = useRouter();
  const t = useTranslate();

  const [isMobileNavBarOpened, setIsMobileNavBarOpened] = useState(false);
  const isMobile = useMediaQuery("(max-width: 560px)");
  const config = useConfig();

  let categoryId = "General";
  if (
    router.query.category &&
    !categories.includes(router.query.category as string)
  ) {
    categoryId = router.query.category as string;
  }

  const [configVariables, setConfigVariables] = useState<AdminConfig[]>();
  const [updatedConfigVariables, setUpdatedConfigVariables] = useState<
    UpdateConfig[]
  >([]);
  const [optionalConfigVariables, setOptionalConfigVariables] =
    useState<AdminConfig[]>();

  const [analyticsStatus, setAnalyticsStatus] =
    useState<AnalyticsStatus | null>(null);

  const [logo, setLogo] = useState<File | null>(null);
  const [darkLogo, setDarkLogo] = useState<File | null>(null);

  const isEditingAllowed = (): boolean => {
    return !configVariables || configVariables[0].allowEdit;
  };

  const saveConfigVariables = async () => {
    if (logo) {
      await configService
        .changeLogo(logo)
        .then(() => {
          setLogo(null);
          toast.success(t("admin.config.notify.logo-success"));
        })
        .catch(toast.axiosError);
    }

    if (darkLogo) {
      await configService
        .changeDarkLogo(darkLogo)
        .then(() => {
          setDarkLogo(null);
          toast.success(t("admin.config.notify.logo-success"));
        })
        .catch(toast.axiosError);
    }

    if (updatedConfigVariables.length > 0) {
      await configService
        .updateMany(updatedConfigVariables)
        .then(() => {
          setConfigVariables((prev) =>
            prev?.map((cv) => {
              const updated = updatedConfigVariables.find(
                (u) => u.key === cv.key,
              );
              return updated ? { ...cv, value: String(updated.value) } : cv;
            }),
          );
          setUpdatedConfigVariables([]);
          toast.success(t("admin.config.notify.success"));
        })
        .catch(toast.axiosError);
      void config.refresh();
    } else {
      toast.success(t("admin.config.notify.no-changes"));
    }
  };

  const updateConfigVariable = (configVariable: UpdateConfig) => {
    if (configVariable.key === "general.appUrl") {
      configVariable.value = sanitizeUrl(configVariable.value);
    }

    const index = updatedConfigVariables.findIndex(
      (item) => item.key === configVariable.key,
    );

    if (index > -1) {
      updatedConfigVariables[index] = {
        ...updatedConfigVariables[index],
        ...configVariable,
      };
    } else {
      setUpdatedConfigVariables([...updatedConfigVariables, configVariable]);
    }
  };

  const sanitizeUrl = (url: string): string => {
    return url.endsWith("/") ? url.slice(0, -1) : url;
  };

  useEffect(() => {
    if (categoryId === "analytics") {
      analyticsService
        .getStatus()
        .then(setAnalyticsStatus)
        .catch(() => {});
    }

    configService.getByCategory(categoryId).then((configVariables) => {
      setConfigVariables(configVariables);
    });

    if (
      categoryId === "email" ||
      categoryId === "security" ||
      categoryId === "share"
    ) {
      configService.getByCategory("smtp").then((smtpConfigVariables) => {
        const optionalConfigVariables = smtpConfigVariables.filter(
          (configVariable) => {
            if (configVariable.key === "smtp.enabled") {
              return configVariable;
            }
          },
        );
        setOptionalConfigVariables(optionalConfigVariables);
      });
    }
  }, [categoryId]);

  return (
    <>
      <Meta title={t("admin.config.title")} />
      <AppShell
        styles={{
          main: {
            background:
              theme.colorScheme === "dark"
                ? theme.colors.dark[8]
                : theme.colors.gray[0],
          },
        }}
        navbar={
          <ConfigurationNavBar
            categoryId={categoryId}
            isMobileNavBarOpened={isMobileNavBarOpened}
            setIsMobileNavBarOpened={setIsMobileNavBarOpened}
          />
        }
        header={
          <ConfigurationHeader
            isMobileNavBarOpened={isMobileNavBarOpened}
            setIsMobileNavBarOpened={setIsMobileNavBarOpened}
          />
        }
      >
        <Container size="lg">
          {!configVariables ? (
            <CenterLoader />
          ) : (
            <>
              {/*
               * Keep custom CSS at the bottom in Appearance settings for better UX.
               */}
              {(() => {
                const customCssConfigVariable = configVariables.find(
                  (configVariable) =>
                    configVariable.key === "appearance.customCss",
                );
                const getEffectiveConfigValue = (key: string): string => {
                  const updatedValue = updatedConfigVariables.find(
                    (item) => item.key === key,
                  );
                  if (updatedValue) return updatedValue.value;

                  const configVariable = configVariables.find(
                    (item) => item.key === key,
                  );
                  return (
                    configVariable?.value ?? configVariable?.defaultValue ?? ""
                  );
                };

                const shouldShowPrimaryColorOverride =
                  getEffectiveConfigValue("appearance.themePrimaryColor") ===
                  "custom";
                const shouldShowCustomPasswordPolicies =
                  getEffectiveConfigValue("security.customPasswordPolicy") ===
                  "true";
                const visibleConfigVariables = configVariables.filter(
                  (configVariable) =>
                    configVariable.key !== "appearance.customCss",
                );

                return (
                  <>
                    <Stack>
                      {!isEditingAllowed() && (
                        <Alert
                          mb={"lg"}
                          variant="light"
                          color="primary"
                          title={t("admin.config.config-file-warning.title")}
                          icon={<TbInfoCircle />}
                        >
                          <FormattedMessage id="admin.config.config-file-warning.description" />
                        </Alert>
                      )}
                      <Title
                        mb={categoryId.toLowerCase() === "s3" ? "xs" : "md"}
                        order={3}
                      >
                        {t("admin.config.category." + categoryId)}
                      </Title>
                      {categoryId.toLowerCase() === "s3" && (
                        <Text color="dimmed" size="sm" mb="md">
                          <FormattedMessage
                            id="admin.config.s3.docs-link"
                            values={{
                              wikiLink: (
                                <Anchor
                                  href="https://smp46.github.io/pingvin-share-x/v2/setup/s3#cors-configuration"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  wiki
                                </Anchor>
                              ),
                            }}
                          />
                        </Text>
                      )}
                      {visibleConfigVariables.map((configVariable) => {
                        if (
                          (configVariable.key ===
                            "appearance.themePrimaryColorOverride" &&
                            !shouldShowPrimaryColorOverride) ||
                          (configVariable.key === "security.minLength" &&
                            !shouldShowCustomPasswordPolicies) ||
                          (configVariable.key === "security.requireLowercase" &&
                            !shouldShowCustomPasswordPolicies) ||
                          (configVariable.key === "security.requireUppercase" &&
                            !shouldShowCustomPasswordPolicies) ||
                          (configVariable.key === "security.requireNumber" &&
                            !shouldShowCustomPasswordPolicies) ||
                          (configVariable.key ===
                            "security.requireSpecialCharacter" &&
                            !shouldShowCustomPasswordPolicies)
                        ) {
                          return null;
                        }

                        return (
                          <Group key={configVariable.key} position="apart">
                            <Stack
                              style={{ maxWidth: isMobile ? "100%" : "40%" }}
                              spacing={0}
                            >
                              <Title order={6}>
                                <FormattedMessage
                                  id={`admin.config.${camelToKebab(
                                    configVariable.key,
                                  )}`}
                                />
                              </Title>

                              <Text
                                sx={{
                                  whiteSpace: "pre-line",
                                }}
                                color="dimmed"
                                size="sm"
                                mb="xs"
                              >
                                <FormattedMessage
                                  id={`admin.config.${camelToKebab(
                                    configVariable.key,
                                  )}.description`}
                                  values={{ br: <br /> }}
                                />
                              </Text>
                            </Stack>
                            <Stack></Stack>
                            <Box style={{ width: isMobile ? "100%" : "50%" }}>
                              {configVariable.key === "analytics.enabled" &&
                                analyticsStatus?.disabledByEnv && (
                                  <Badge color="gray" mb="xs">
                                    <FormattedMessage id="admin.analytics.card.disabledByEnv" />
                                  </Badge>
                                )}
                              <AdminConfigInput
                                key={configVariable.key}
                                configVariable={
                                  configVariable.key === "analytics.enabled" &&
                                  analyticsStatus?.disabledByEnv
                                    ? { ...configVariable, allowEdit: false }
                                    : configVariable
                                }
                                updateConfigVariable={updateConfigVariable}
                                allConfigVariables={configVariables}
                                updatedConfigVariables={updatedConfigVariables}
                                optionalConfigVariables={
                                  optionalConfigVariables
                                }
                              />
                            </Box>
                          </Group>
                        );
                      })}
                      {categoryId == "analytics" && analyticsStatus && (
                        <Stack spacing="xs" align="flex-start">
                          {!isEditingAllowed() && (
                            <Text size="sm" color="dimmed">
                              <FormattedMessage id="admin.analytics.config.yamlHint" />
                            </Text>
                          )}
                          <Text size="sm" color="dimmed">
                            {analyticsStatus.lastSentAt ? (
                              <FormattedMessage
                                id="admin.analytics.config.lastSent"
                                values={{
                                  date: new Date(
                                    analyticsStatus.lastSentAt,
                                  ).toLocaleString(),
                                }}
                              />
                            ) : (
                              <FormattedMessage id="admin.analytics.config.neverSent" />
                            )}
                          </Text>
                          <AnalyticsPreviewButton variant="default" />
                        </Stack>
                      )}
                      {categoryId == "appearance" && (
                        <LogoConfigInput
                          logo={logo}
                          setLogo={setLogo}
                          darkLogo={darkLogo}
                          setDarkLogo={setDarkLogo}
                        />
                      )}
                      {categoryId == "appearance" &&
                        customCssConfigVariable && (
                          <Group
                            key={customCssConfigVariable.key}
                            position="apart"
                          >
                            <Stack
                              style={{ maxWidth: isMobile ? "100%" : "40%" }}
                              spacing={0}
                            >
                              <Title order={6}>
                                <FormattedMessage
                                  id={`admin.config.${camelToKebab(
                                    customCssConfigVariable.key,
                                  )}`}
                                />
                              </Title>

                              <Text
                                sx={{
                                  whiteSpace: "pre-line",
                                }}
                                color="dimmed"
                                size="sm"
                                mb="xs"
                              >
                                <FormattedMessage
                                  id={`admin.config.${camelToKebab(
                                    customCssConfigVariable.key,
                                  )}.description`}
                                  values={{ br: <br /> }}
                                />
                              </Text>
                            </Stack>
                            <Stack></Stack>
                            <Box style={{ width: isMobile ? "100%" : "50%" }}>
                              <AdminConfigInput
                                key={customCssConfigVariable.key}
                                configVariable={customCssConfigVariable}
                                updateConfigVariable={updateConfigVariable}
                                allConfigVariables={configVariables}
                                updatedConfigVariables={updatedConfigVariables}
                                optionalConfigVariables={
                                  optionalConfigVariables
                                }
                              />
                            </Box>
                          </Group>
                        )}
                      {/* {categoryId === "security" && shouldShowCustomPasswordPolicies && ( */}
                      {/**/}
                      {/* )} */}
                    </Stack>
                  </>
                );
              })()}
              <Group mt="lg" position="right">
                {categoryId == "smtp" && (
                  <TestEmailButton
                    configVariablesChanged={updatedConfigVariables.length != 0}
                    saveConfigVariables={saveConfigVariables}
                  />
                )}
                {categoryId == "cache" && (
                  <TestRedisButton
                    configVariablesChanged={updatedConfigVariables.length != 0}
                    saveConfigVariables={saveConfigVariables}
                  />
                )}
                <Button onClick={saveConfigVariables}>
                  <FormattedMessage id="common.button.save" />
                </Button>
              </Group>
            </>
          )}
        </Container>
      </AppShell>
    </>
  );
}
