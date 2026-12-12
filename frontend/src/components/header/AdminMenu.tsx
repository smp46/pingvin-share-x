import { ActionIcon, Menu } from "@mantine/core";
import { HoverTip } from "../core/HoverTip";
import useTranslate from "../../hooks/useTranslate.hook";
import { TbSettings } from "react-icons/tb";
import { useState } from "react";
import Link from "next/link";
import useAdminNavLinks from "../../hooks/useAdminNavLinks.hook";

export default function AdminMenu() {
  const [menuOpened, setMenuOpened] = useState(false);
  const t = useTranslate();
  const adminLinks = useAdminNavLinks();

  return (
    <Menu position="bottom-start" withinPortal onChange={setMenuOpened}>
      <Menu.Target>
        <ActionIcon aria-label={t("navbar.avatar.admin")}>
          <HoverTip label={t("navbar.avatar.admin")} disabled={menuOpened}>
            <div>
              <TbSettings size={19} />
            </div>
          </HoverTip>
        </ActionIcon>
      </Menu.Target>

      <Menu.Dropdown>
        {adminLinks.map((adminLink) => {
          if (adminLink.external) {
            return (
              <Menu.Item
                key={adminLink.route}
                component="a"
                href={adminLink.route}
                target="_blank"
                rel="noopener noreferrer"
                icon={<adminLink.icon />}
              >
                {adminLink.title}
              </Menu.Item>
            );
          }
          return (
            <Menu.Item
              key={adminLink.route}
              component={Link}
              href={adminLink.route}
              icon={<adminLink.icon />}
            >
              {adminLink.title}
            </Menu.Item>
          );
        })}
      </Menu.Dropdown>
    </Menu>
  );
}
