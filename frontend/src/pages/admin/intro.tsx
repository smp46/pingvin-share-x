import {
  Anchor,
  Button,
  Center,
  Container,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import Link from "next/link";
import { useState } from "react";
import AnalyticsConsentCard from "../../components/admin/AnalyticsConsentCard";
import Logo from "../../components/Logo";
import Meta from "../../components/Meta";
import useHomeHref from "../../hooks/homeHref.hook";

const Intro = () => {
  const homeRef = useHomeHref();
  const [analyticsDecided, setAnalyticsDecided] = useState(false);

  return (
    <>
      <Meta title="Intro" />
      <Container size="xs">
        <Stack>
          <Center>
            <Logo height={80} width={80} />
          </Center>
          <Center>
            <Title order={2}>Welcome to Pingvin Share X</Title>
          </Center>
          <Text>
            If you enjoy Pingvin Share X please ⭐️ it on{" "}
            <Anchor
              target="_blank"
              href="https://github.com/smp46/pingvin-share-x"
            >
              GitHub
            </Anchor>{" "}
          </Text>
          <Text>
            You can also support development via{" "}
            <Anchor target="_blank" href="https://github.com/sponsors/smp46">
              GitHub Sponsors ❤️
            </Anchor>{" "}
          </Text>
          <Text>Enough talked, have fun with Pingvin Share X!</Text>
          {!analyticsDecided && (
            <AnalyticsConsentCard onDecided={() => setAnalyticsDecided(true)} />
          )}
          <Text mt="lg">How to you want to continue?</Text>
          <Stack>
            <Button href="/admin/config/general" component={Link}>
              Customize configuration
            </Button>
            <Button href={homeRef} component={Link} variant="light">
              Explore Pingvin Share X
            </Button>
          </Stack>
        </Stack>
      </Container>
    </>
  );
};

export default Intro;
