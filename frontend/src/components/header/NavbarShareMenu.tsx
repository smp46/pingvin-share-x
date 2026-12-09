import { ActionIcon, Menu } from "@mantine/core";
import Link from "next/link";
import { TbArrowLoopLeft, TbLink, TbMailbox } from "react-icons/tb";
import { FormattedMessage } from "react-intl";
import { HoverTip } from "../../components/core/HoverTip";
import useConfig from "../../hooks/config.hook";
import useTranslate from "../../hooks/useTranslate.hook";
import { useState } from "react";

const NavbarShareMneu = () => {
  const t = useTranslate();
  const config = useConfig();
  const [menuOpened, setMenuOpened] = useState(false);

  return (
    <Menu position="bottom-start" withinPortal onChange={setMenuOpened}>
      <Menu.Target>
        <ActionIcon aria-label={t("common.button.shares")}>
          <HoverTip label={t("common.button.shares")} disabled={menuOpened}>
            <div>
              <TbLink size={19} />
            </div>
          </HoverTip>
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item component={Link} href="/account/shares" icon={<TbLink />}>
          <FormattedMessage id="navbar.links.shares" />
        </Menu.Item>
        <Menu.Item
          component={Link}
          href="/account/reverseShares"
          icon={<TbArrowLoopLeft />}
        >
          <FormattedMessage id="navbar.links.reverse" />
        </Menu.Item>
        {config.get("share.enableUserRecipients") && (
          <Menu.Item
            component={Link}
            href="/account/received"
            icon={<TbMailbox />}
          >
            <FormattedMessage id="navbar.links.received" />
          </Menu.Item>
        )}
      </Menu.Dropdown>
    </Menu>
  );
};

export default NavbarShareMneu;
