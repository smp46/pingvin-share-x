import * as yup from "yup";
import type useTranslate from "../hooks/useTranslate.hook";

export const usernameSchema = (t: ReturnType<typeof useTranslate>) =>
  yup
    .string()
    .trim()
    .min(3, t("common.error.too-short", { length: 3 }))
    .max(32, t("common.error.too-long", { length: 32 }))
    .matches(/^[a-zA-Z0-9_.]*$/, t("signup.error.username-invalid"));

export const editUsernameSchema = (
  t: ReturnType<typeof useTranslate>,
  current?: string,
) =>
  yup.lazy((value) =>
    (typeof value === "string" ? value.trim() : value) === current
      ? yup.string()
      : usernameSchema(t).required(t("common.error.field-required")),
  );
