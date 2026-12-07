---
id: installation
---

# Installation

### Installation with Docker (recommended)

1. Download the `docker-compose.yml` file
2. Run `docker compose up -d`

The website is now listening on `http://localhost:3000`, have fun with Pingvin Share X!

### Installation with Portainer

1. In the **Stacks** menu, click the **Add stack** button
2. Give you stack a name (ex. pingvinsharex)
3. In the web editor, paste the content of the [docker-compose](https://github.com/smp46/pingvin-share-x/blob/main/docker-compose.yml) file.
4. Edit the external port and the environment variables (optional).
5. Click on **Deploy the stack**.

Your container is now listening on `http://localhost:<externalport>`, have fun with Pingvin Share X!

### Stand-alone Installation

Required tools:

- [Node.js](https://nodejs.org/en/download/) >= 22
- [Git](https://git-scm.com/downloads)
- [pm2](https://pm2.keymetrics.io/) for running Pingvin Share in the background

```bash
git clone https://github.com/smp46/pingvin-share-x
cd pingvin-share

# Checkout the latest version
git fetch --tags && git checkout $(git describe --tags `git rev-list --tags --max-count=1`)

# Start the backend
cd backend
npm install
npm run build
pm2 start --name="pingvin-share-x-backend" npm -- run prod

# Start the frontend
cd ../frontend
npm install
npm run build
API_URL=http://localhost:8080 # Set the URL of the backend, default: http://localhost:8080
pm2 start npm --name "pingvin-share-x-frontend" -- run start
```

**Uploading Large Files**: By default, Pingvin Share X uses a built-in reverse proxy to reduce the installation steps. However, this reverse proxy is not optimized for uploading large files. If you wish to upload larger files, you can either use the Docker installation or set up your own reverse proxy. An example configuration for Caddy can be found in `./reverse-proxy/Caddyfile`.

The website is now listening on `http://localhost:3000`, have fun with Pingvin Share X!

### Installing as an App (PWA)

Pingvin Share X can be installed as an app on Android (Chrome) and other platforms. This requires the site to be served over HTTPS.

- The app name shown on the home screen is the **App name** configured under _Settings → Administration → General_. Android updates the manifest of installed apps by itself, but this can take a few days. Reinstalling the app applies a changed name immediately.
- On Android, the installed app appears in the system share sheet. Photos and documents shared to it are opened in the upload page and can be shared right away. If you are not signed in, the files are kept on your device and added to the upload page after signing in. This works in Chrome. iOS does not support sharing files to web apps.
- Android registers an already installed app as a share target when it updates the app, which can take a few days. If the app does not show up in the share sheet after an update, reinstall it once.
- The background of the app icon and the splash screen follows the **Color scheme** setting (_Settings → Administration → Appearance_): white for light, dark for dark. With _system_, white is used. Logos with a transparent background are placed on this background with some padding.

### Alternative Deployments

Pingvin Share X can also be deployed via the following platforms:

#### Zenith

[![Deploy with Zenith](https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg)](https://zenith.hosting/host/pingvin-share-x)

One-click managed Pingvin Share X.<br />
DISCLAIMER: A portion of each subscription goes to the Pingvin Share X project.

#### Simafri

[![Self-host on Simafri](https://www.simafri.com/assets/img/self-host-on-simafri.svg)](https://www.simafri.com/en/guides/self-host-pingvin-share-x/)

Step-by-step guide to run Pingvin Share X on a managed VPS.

If you run a platform or know of a platform which supports deployments of Pingvin, please open a PR and it can be added here.

