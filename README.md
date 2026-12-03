# Prism

**See every screen clearly.**

You join a meeting late, someone is sharing a dense chart, and you'd rather not interrupt everyone to ask what it means. Prism is a panel inside Zoom where you can ask about the shared screen, and the answer appears only in your panel.

I'm building it for the Next Lab Zoom Fellowship at Arizona State University. The [project site](https://prismforzoom.vercel.app) has a demo with scripted answers.

## From screen share to answer

Zoom sends a video stream through RTMS. The server keeps enough H.264 video to produce a complete frame, then uses FFmpeg to turn it into a JPEG when it's needed. The image and your request go to a Claude vision model, through ASU CreateAI or directly to Anthropic. The answer returns over a WebSocket connection to your panel.

The panel can describe the screen, explain it, or say what changed since your last answer, and it takes questions and follow-ups. By default each participant gets 60 requests and automatic updates per 24 hours in a meeting, and waits 5 seconds between requests.

Built with **Node.js, Express, Zoom’s Apps and RTMS SDKs, ASU CreateAI or the Anthropic SDK, WebSockets, and FFmpeg**, with plain JavaScript in the panel.

The server identifies each participant from the encrypted context Zoom sends when it loads the panel, and a reply goes only to the connection that asked. It receives screen sharing, not meeting audio, camera video, chat, or transcripts. Images and questions, plus the earlier answer when a request builds on it, go to the model provider without redaction. With an accessibility mode on, images are also sent as the screen changes. Prism doesn't notify the person presenting.

By default no screen content is kept on disk. Decoding makes a temporary image that is deleted once it has been read; if the server crashes first, a later cleanup removes it. Development tools can save more: `ZOOM_LENS_SAVE_CAPTURES=1` records the share, and some scripts run by hand write images or the model's last answer. While it runs, the server checks hourly and deletes recordings in `captures/` and images in `snapshots/` older than 24 hours by default; what those scripts write elsewhere has to be deleted by hand. See the [privacy notes](docs/privacy.md).

## Where it stands

On 2 December 2026 a real meeting ran end to end from a laptop behind ngrok: Zoom sent the start event, the server joined the screen-share stream, and Describe answered in about 4 seconds through ASU CreateAI. Events had stopped after 29 September because the RTMS Started and Stopped scopes were marked optional, so Zoom left them out when the app was added. The host's off switch has automated tests but hasn't been checked in a live meeting; it appears only when the original host started Prism. Prism isn't hosted yet: Azure for Students wouldn't allow a small enough server, so the host is still being chosen.

Demos use an opt-in fallback that captures the display of the Mac running the server. Answers to requests say when they came from it; automatic updates don't yet.

Two optional accessibility modes describe screen changes and flag or explain information shown only by color. Image checks on the server decide when to ask the model, and each update goes to everyone in the meeting who turned that mode on. Neither mode has been tested with its intended users yet ([design notes](docs/accessibility.md)).

## Run locally

Requires Node.js 22.9+ on an Apple silicon Mac or x64 Linux, a configured Zoom Marketplace app, and an ASU CreateAI token or an Anthropic API key. `npm ci` downloads FFmpeg.

```bash
git clone https://github.com/richithareddyy/Prism.git
cd Prism
npm ci
npm test
cp .env.example .env
```

Set the Zoom credentials, webhook secret, and API key in `.env`, check that your account can use the model named there, then run `npm start`. The server defaults to port 8080. Zoom needs a stable HTTPS address; [deployment instructions](docs/deploy.md) cover that setup. `/healthz` shows when Zoom last reached the server since it started.

`npm test` checks panel identity and webhook signatures, session isolation, host controls, rate limits, accessibility triggers, retention, what the server logs, the warning about missing Zoom permissions, and the CreateAI request format against a local stand-in. It doesn't call a real model or measure answer accuracy, and answers can misread a screen.

[Full guide](GUIDE.md) · [Live meeting checklist](docs/live-test.md) · [Panel protocol](docs/protocol.md) · [Marketplace notes](docs/marketplace.md)

[Privacy Policy](https://prismforzoom.vercel.app/privacy.html) · [Terms](https://prismforzoom.vercel.app/terms.html) · [Support](https://prismforzoom.vercel.app/support.html)

Started from Zoom’s RTMS JavaScript quickstart, credited in [LICENSE](LICENSE).
