import { ChevronDown } from "lucide-react";

const PROXY_GUIDE =
  "https://github.com/akashbroo007/Rekordly/blob/main/docs/WEB_RECORDER.md#optional-free-cors-proxy";

export function HelpSection() {
  return (
    <section className="rec-help" id="how-it-works" aria-labelledby="rec-help-title">
      <div className="rec-help-head">
        <span className="rec-eyebrow">How it works</span>
        <h2 id="rec-help-title">A recorder that runs in the tab.</h2>
        <p>
          The video is played by this page, captured with the browser’s own
          MediaRecorder, and written straight to your device. Nothing is uploaded,
          there is no account, and there is no server to pay for.
        </p>
      </div>

      <ol className="rec-steps">
        <li>
          <span className="rec-step-number">1</span>
          <strong>Paste a direct stream link</strong>
          <p>A .m3u8 playlist or a direct .mp4/.webm file. The page holding the player is not enough.</p>
        </li>
        <li>
          <span className="rec-step-number">2</span>
          <strong>Press record</strong>
          <p>Pick 720p by default, or source quality. Split long sessions into parts to save memory.</p>
        </li>
        <li>
          <span className="rec-step-number">3</span>
          <strong>Save the file</strong>
          <p>Each finished part downloads automatically, and stays listed here so you can save it again.</p>
        </li>
      </ol>

      <div className="rec-faq">
        <h3>Good to know</h3>

        <details>
          <summary>
            <span>Why does a stream link fail to load?</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <p>
            Browsers can only read a stream when its host allows cross-origin
            requests (CORS). Links also expire quickly on live sites, and a page URL
            is not a stream URL. If the link plays on its own in a new tab but not
            here, the host is blocking cross-origin playback — the optional free
            proxy in Advanced fixes that. DRM-protected streams cannot be recorded
            in any browser.
          </p>
        </details>

        <details>
          <summary>
            <span>Where are my recordings stored?</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <p>
            In this tab’s memory, until you close it. Each finished part is offered
            as a download (Chrome: Downloads; iOS: the Files app). Save anything you
            want to keep before closing the page — nothing is uploaded and no copy
            exists anywhere else.
          </p>
        </details>

        <details>
          <summary>
            <span>How long can I record?</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <p>
            As long as the stream runs, within your device’s memory. Long captures
            are the reason “Save as parts” exists: every 10, 30, or 60 minutes the
            current file closes, downloads, and frees its memory before the next one
            starts. On phones, keep the page in the foreground and the screen on —
            mobile browsers freeze background tabs.
          </p>
        </details>

        <details>
          <summary>
            <span>Does it work on iPhone and Android?</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <p>
            Yes — Chrome on Android and Safari 17+ on iOS both support the capture
            pipeline. iPhone recordings are written as MP4 (H.264/AAC); Chrome and
            Firefox produce WebM (VP9/Opus). Both play in every modern browser and in
            VLC. There is no app to install: add this page to your home screen if you
            want a one-tap shortcut.
          </p>
        </details>

        <details>
          <summary>
            <span>Why is it free?</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <p>
            Because it is a static page. The capture runs on your hardware and the
            file goes to your disk — there is no backend, no queue, and no bandwidth
            bill. Hosting is the same free Cloudflare Pages deployment as the rest of
            rekordly.in. The source is Apache-2.0 on
            {" "}
            <a href="https://github.com/akashbroo007/Rekordly" target="_blank" rel="noreferrer">
              GitHub
            </a>
            .
          </p>
        </details>

        <details>
          <summary>
            <span>Can it find the stream from a page or username?</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <p>
            No. Extracting a stream from a site page needs a backend (that is what the
            desktop app’s yt-dlp engine does). The web recorder only records a direct
            link you paste, which is what keeps it free and dependency-less. For
            monitoring and automatic recording, use the
            {" "}
            <a href="/download">desktop app</a>
            .
          </p>
        </details>

        <details>
          <summary>
            <span>How do I set up the optional proxy?</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <p>
            It is a single-file Cloudflare Worker you deploy once to your own free
            account, then paste its URL under Advanced. The setup guide is in the
            {" "}
            <a href={PROXY_GUIDE} target="_blank" rel="noreferrer">
              repository
            </a>
            . Without a proxy, links from hosts that already allow CORS work fine.
          </p>
        </details>
      </div>

      <p className="rec-legal">
        Only record content you have the right to record. You are responsible for
        following the terms of service of the site you are recording from.
      </p>
    </section>
  );
}
