# Putting Prism on a server

Prism needs one address that is always up. Zoom sends its webhooks there,
the panel loads from it, and the panel's WebSocket connects back to it.

A laptop behind ngrok isn't enough, and not only because it sleeps. Zoom
revalidates the webhook endpoint every 72 hours and expects an answer within
3 seconds. After six failed revalidations in a row it stops sending events and
switches the subscription off, which is how events stopped reaching Prism in
September. An always-on server answers every revalidation.

## What the server needs

- **The container in `Dockerfile`, on x64.** It is the supported way to run
  Prism on a server, and it has been run end to end on Linux: the RTMS SDK,
  ffmpeg decoding, webhooks and the panel. It isn't just a convenience. The RTMS
  SDK needs `GLIBCXX_3.4.31`, which Debian bookworm and other older systems
  lack, so on those the server stops at startup with `GLIBCXX_3.4.31 not found`.
  A host's built-in Node environment may be one of them.
- HTTPS, and WebSocket support on the same address.
- An instance that doesn't sleep (see above).

Nothing has to be stored on disk, and the app folder can be read-only. Answers
come from memory. Lines saying `failed to open file [/app/logs/node_1]` are
harmless: the RTMS SDK logs to a `logs` folder only if one exists. Don't create
it, so that no meeting details are written to disk.

## Deploying on Render

The repository has a Blueprint, `render.yaml`.

1. On render.com, sign in with GitHub, then **New**, then **Blueprint**, and
   pick the Prism repository.
2. Render asks for the secret values. Copy them from your local `.env`:
   `ZM_RTMS_CLIENT`, `ZM_RTMS_SECRET`, `ZM_RTMS_SECRET_TOKEN`,
   `CREATEAI_API_KEY` and `VISION_MODEL`. They are stored by Render and never
   committed. The testing settings are already fixed at `0`.
3. Choose a plan that doesn't sleep, and create it.
4. Note the address, which looks like `https://prism.onrender.com`, and
   check it:

```
curl -s https://NEW/healthz
```

Expect `{"ok":true,...}`. `PORT` comes from Render, and the server reads it.

Any host that runs a container works the same way, such as DigitalOcean App
Platform, Railway, Fly.io or Azure: point it at the `Dockerfile`, set the health
check to `/healthz`, listen on the `PORT` it provides, and add the environment
variables above.

## Deploying on an Azure virtual machine

A small VM running the container, with Caddy in front for HTTPS. It needs a
subscription that allows a B-series size; in December 2026 Azure for Students
didn't, with only five regions allowed and a quota of zero, so this hasn't been
done.

1. In the Azure portal, create a virtual machine: Ubuntu Server 24.04 LTS,
   x64, size **B2ats v2** (covered by the student free hours for the first
   year), SSH key sign-in, and inbound ports 22, 80 and 443.
2. Once it exists, open its public IP address. Set the assignment to
   **Static**, and give it a **DNS name label** such as `prism-zoom`. The
   address becomes `prism-zoom.REGION.cloudapp.azure.com`; that is `NEW` below.
   In the network settings, limit port 22 to your own IP address.
3. Leave auto-shutdown off; the server must answer Zoom at any hour. Under
   Cost Management, add a budget with an email alert so the credit can't run
   out unnoticed.
4. Sign in with `ssh azureuser@NEW` and set it up. The swap file is there
   because the B2ats v2 has 1 GiB of memory.

```
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
sudo apt update && sudo apt install -y docker.io git
sudo usermod -aG docker $USER && exit
```

5. Sign in again, then fetch and build Prism:

```
git clone https://github.com/richithareddyy/Prism.git && cd Prism
docker build -t prism .
```

6. Write the settings to `~/prism.env` with `nano ~/prism.env`, then
   `chmod 600 ~/prism.env`. It needs `ZM_RTMS_CLIENT`, `ZM_RTMS_SECRET`,
   `ZM_RTMS_SECRET_TOKEN`, `CREATEAI_API_KEY`, `VISION_MODEL`, and
   `ZOOM_LENS_PUBLIC_URL=https://NEW`. Leave out the testing settings; they
   default to off.
7. Start Prism and Caddy. Caddy gets a certificate for `NEW` on its own and
   passes the panel's WebSocket through.

```
docker network create prism
docker run -d --name prism --network prism --restart unless-stopped --env-file ~/prism.env prism
docker run -d --name caddy --network prism --restart unless-stopped -p 80:80 -p 443:443 \
  -v caddy_data:/data caddy:2 caddy reverse-proxy --from NEW --to prism:8080
```

8. Check `curl -s https://NEW/healthz` from your laptop, and read the log with
   `docker logs prism`.

To update after a push: `git pull`, `docker build -t prism .`,
`docker rm -f prism`, and the same `docker run` line for Prism.

## Pointing Zoom at it

In the Marketplace, on the Prism app, replace the tunnel address everywhere
it appears. Missing one is the usual way this goes wrong.

| Where | Value |
|---|---|
| OAuth Redirect URL | `https://NEW/auth/callback` |
| OAuth Allow List | `https://NEW` |
| Event Subscription, Event notification endpoint URL | `https://NEW` |
| Surface, Home URL | `https://NEW` |
| Surface, Domain Allow List | `NEW` |
| Deauthorization Notification URL (production) | `https://NEW/zoom/deauthorized` |

Then, in the event subscription:

1. Make sure the events are **RTMS Started** and **RTMS Stopped**.
2. Save. Zoom checks a new endpoint URL when it is saved, and the server log
   shows `VALIDATION passed`, with the time under `lastValidation` in
   `/healthz`. The edit form in November 2026 had no separate Validate
   button; if yours has one, press it before saving.

Under Surface, In-client App Features, make sure **Zoom App SDK** is on and
**startRTMS** is in its APIs, so the panel's Start button works. It needs the
Zoom desktop client 6.5.5 or later.

## Checking the whole chain

1. Start a meeting, share your screen, and open Prism from **Apps**.
2. The panel says **Not started**. Press **Start Prism in this meeting**.
   As host it starts straight away; for anyone else, Zoom asks the host.
3. The server log shows `Webhook: meeting.rtms_started`, then
   `JOIN CONFIRMED`, then `DESKSHARE frame #1`, and the panel says **Ready**.
   `/healthz` shows the time under `lastWebhook`.
4. Press **Describe screen**.

If nothing arrives after step 2, `/healthz` says whether Zoom has reached the
server at all. A `Rejected a POST because ...` line says why a request was
refused, for example a secret token that doesn't match the Marketplace.

## Running it on a laptop instead

Still useful for development: `npm start` with a `.env`, and an ngrok tunnel
whose address is in `ZOOM_LENS_PUBLIC_URL` and in the Marketplace settings
above. On a laptop, `ZOOM_LENS_LOCAL_SCREEN=1` can read the machine's own
display when the meeting stream isn't available; it does nothing on a server,
which has no display.
