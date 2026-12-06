import { describe, expect, it } from 'vitest';
import { buildDirectFfmpegArgs, buildFormatSelector, parseFfmpegTimeSeconds } from './yt-dlp';

const FORBIDDEN_LIVE = ['-vf', 'libx264', 'libx265', 'libvpx', '-c:v ', 'scale='];

describe('copy-only gate (plan §7)', () => {
  it.each([undefined, '', 'best'])('best/unset quality (%s) captures with -c copy and no scaler/encoder', (quality) => {
    const args = buildDirectFfmpegArgs('https://example.com/live.m3u8', '/tmp/out.mp4', { quality });
    expect(args).toContain('-c');
    expect(args).toContain('copy');
    const joined = args.join(' ');
    for (const token of FORBIDDEN_LIVE) {
      expect(joined).not.toContain(token);
    }
  });

  it('keeps fragmented-mp4 flags on the copy path (crash resilience, §12)', () => {
    const args = buildDirectFfmpegArgs('https://example.com/live.m3u8', '/tmp/out.mp4', {});
    expect(args.join(' ')).toContain('+frag_keyframe+empty_moov+default_base_moof');
  });

  it('keeps reconnect flags on the copy path (class A transient handling)', () => {
    const args = buildDirectFfmpegArgs('https://example.com/live.m3u8', '/tmp/out.mp4', {});
    expect(args).toEqual(expect.arrayContaining(['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5']));
  });

  it('drops -reconnect_streamed for plugin-local loopback proxy URLs (vendored ffmpeg master EOF spin-loop)', () => {
    // Stripchat MouflonProxy / Dreamcam VR bridge: ffmpeg master re-issues the
    // playlist GET on every streamed reconnect and the stateless local server
    // answers EOF, spinning the capture to zero bytes (v0.1.1 blank recordings).
    for (const url of ['http://127.0.0.1:7734/index.m3u8', 'http://localhost:4411/index.m3u8']) {
      const args = buildDirectFfmpegArgs(url, '/tmp/out.mp4', {});
      expect(args).toEqual(expect.arrayContaining(['-reconnect', '1', '-reconnect_delay_max', '5']));
      expect(args.join(' ')).not.toContain('-reconnect_streamed');
    }
  });

  it('drops -reconnect_streamed for Kick/IVS LL-HLS edges (vendored ffmpeg master zero-byte captures)', () => {
    // Every Kick playback URL is an Amazon IVS host (playlist/playback.
    // live-video.net); the vendored ffmpeg master build (libavformat 63.x)
    // spin-connections those under -reconnect_streamed ("Will reconnect …
    // error=End of file" × ∞) → 0 bytes recorded → RECORDING_NO_DATA. Plain
    // -reconnect/-reconnect_delay_max records fine on the same endpoint.
    for (const url of [
      'https://fa723fc1b171.aps32.playlist.live-video.net/v1/playlist/Cp8GjV.some.token.m3u8',
      'https://fa723fc1b171.us-west-2.playback.live-video.net/api/video/v1/us-west-2.196233775518.channel.CGcY5kz4XZoH.m3u8?token=x',
    ]) {
      const args = buildDirectFfmpegArgs(url, '/tmp/out.mp4', {});
      expect(args).toEqual(expect.arrayContaining(['-reconnect', '1', '-reconnect_delay_max', '5']));
      expect(args.join(' ')).not.toContain('-reconnect_streamed');
    }
  });

  it('forwards headers/cookies/user-agent without altering the copy codec path', () => {
    const args = buildDirectFfmpegArgs('https://example.com/live.m3u8', '/tmp/out.mp4', {
      headers: { 'User-Agent': 'UA', Referer: 'https://example.com/' },
      cookies: [{ name: 'session', value: 'abc' }],
    });
    const joined = args.join(' ');
    expect(joined).toContain('-user_agent');
    expect(joined).toContain('Referer: https://example.com/');
    expect(joined).toContain('Cookie: session=abc');
    expect(joined).not.toContain('-vf');
  });

  it('explicit downgrade STILL captures copy-only live (transcode moved to the background pool)', () => {
    const args = buildDirectFfmpegArgs('https://example.com/live.m3u8', '/tmp/out.mp4', { quality: '720p' });
    const joined = args.join(' ');
    expect(joined).toContain('-c copy');
    for (const token of FORBIDDEN_LIVE) {
      expect(joined).not.toContain(token);
    }
  });

  it('yt-dlp fallback selector stays source-quality (no live transcode there either)', () => {
    expect(buildFormatSelector('best')).toBe('bestvideo+bestaudio/best');
    expect(buildFormatSelector(undefined)).toBe('bestvideo+bestaudio/best');
  });

  it('proxied capture adds -http_proxy BEFORE the input url (ffmpeg input option)', () => {
    const args = buildDirectFfmpegArgs('https://example.com/live.m3u8', '/tmp/out.mp4', {
      proxyUrl: 'http://127.0.0.1:48065',
    });
    const proxyIdx = args.indexOf('-http_proxy');
    expect(proxyIdx).toBeGreaterThan(-1);
    expect(args[proxyIdx + 1]).toBe('http://127.0.0.1:48065');
    const inputIdx = args.indexOf('-i');
    expect(proxyIdx).toBeLessThan(inputIdx);
  });

  it('no proxyUrl means no proxy flag (direct recordings are untouched)', () => {
    const args = buildDirectFfmpegArgs('https://example.com/live.m3u8', '/tmp/out.mp4', {});
    expect(args).not.toContain('-http_proxy');
    expect(args).not.toContain('-proxy');
  });
});

describe('ffmpeg time= parsing (media-based duration cap)', () => {
  it.each([
    ['00:07:27.27', 447.27],
    ['01:00:00', 3600],
    ['59.9', 59.9],
    ['12:34', 754],
  ])('parses %s to %i seconds', (raw, expected) => {
    expect(parseFfmpegTimeSeconds(raw)).toBeCloseTo(expected, 2);
  });

  it.each(['N/A', '', '-577014:32:22.77', 'abc:x:y', '12:x'])('collapses garbage %s to 0', (raw) => {
    expect(parseFfmpegTimeSeconds(raw)).toBe(0);
  });
});
