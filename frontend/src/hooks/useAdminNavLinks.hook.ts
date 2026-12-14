import { TbLink, TbRefresh, TbSettings, TbUsers } from "react-icons/tb";
import type { IconType } from "react-icons";
import useTranslate from "./useTranslate.hook";
import { useEffect, useState } from "react";
import configService from "../services/config.service";

export type AdminNavLink = {
  title: string;
  icon: IconType;
  route: string;
  external?: boolean;
};

const useAdminNavLinks = () => {
  const t = useTranslate();

  const [links, setLinks] = useState<AdminNavLink[]>([
    {
      title: t("admin.button.config"),
      icon: TbSettings,
      route: "/admin/config/general",
    },
    {
      title: t("admin.button.users"),
      icon: TbUsers,
      route: "/admin/users",
    },
    {
      title: t("admin.button.shares"),
      icon: TbLink,
      route: "/admin/shares",
    },
  ]);

  useEffect(() => {
    let cancelled = false;
    configService
      .isNewReleaseAvailable()
      .then((isNewReleaseAvailable) => {
        if (cancelled || !isNewReleaseAvailable) return;
        setLinks((prev) => {
          if (
            prev.some(
              (link) =>
                link.route ===
                "https://github.com/smp46/pingvin-share-x/releases/latest",
            )
          ) {
            return prev;
          }
          return [
            ...prev,
            {
              title: t("admin.button.update"),
              icon: TbRefresh,
              route: "https://github.com/smp46/pingvin-share-x/releases/latest",
              external: true,
            },
          ];
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return links;
};

export default useAdminNavLinks;
