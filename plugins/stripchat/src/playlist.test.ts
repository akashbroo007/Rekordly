/**
 * Unit tests for Stripchat master-playlist variant selection.
 *
 * Fixture shapes mirror a live master playlist captured from a public room:
 * the source variant is higher than the variant the web player requests.
 */
import { describe, expect, it } from 'vitest';
import {
  parseMasterPkey,
  parseMasterPlaylist,
  parsePkeyFromUrl,
  parsePschFromUrl,
  qualityOptionsForVariants,
  signVariantUrl,
  variantRankScore,
} from './playlist';

const MASTER_URL = 'https://edge-hls.doppiocdn.org/hls/228796749/master/228796749_auto.m3u8';
const MASTER_BODY = `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-MOUFLON:PSCH:v2:NTK9aqcLmNFMWrpQ
#EXT-X-STREAM-INF:BANDWIDTH=4649779,CODECS="avc1.4d0028,mp4a.40.2",RESOLUTION=1080x1440,FRAME-RATE=29.000,NAME="source"
https://media-hls.doppiocdn.org/b-hls-18/228796749/228796749.m3u8?playlistType=standard&preferredVideoCodec=h264
#EXT-X-STREAM-INF:BANDWIDTH=2079024,CODECS="avc1.4d601f,mp4a.40.2",RESOLUTION=720x960,FRAME-RATE=26.000,NAME="960p"
https://media-hls.doppiocdn.org/b-hls-18/228796749/228796749_960p.m3u8?playlistType=standard&preferredVideoCodec=h264
#EXT-X-STREAM-INF:BANDWIDTH=1000000,CODECS="avc1.4d6016,mp4a.40.2",RESOLUTION=360x480,FRAME-RATE=26.000,NAME="480p"
https://media-hls.doppiocdn.org/b-hls-18/228796749/228796749_480p.m3u8?playlistType=standard&preferredVideoCodec=h264
`;

describe('parseMasterPlaylist', () => {
  it('parses variants with name, resolution, bandwidth and resolved URLs', () => {
    const variants = parseMasterPlaylist(MASTER_BODY, MASTER_URL);
    expect(variants).toHaveLength(3);
    expect(variants[0]).toMatchObject({
      name: 'source',
      resolution: '1080x1440',
      bandwidth: 4649779,
      url: 'https://media-hls.doppiocdn.org/b-hls-18/228796749/228796749.m3u8?playlistType=standard&preferredVideoCodec=h264',
    });
    expect(variants[1]).toMatchObject({ name: '960p', resolution: '720x960' });
  });

  it('resolves relative variant URLs against the master URL', () => {
    const variants = parseMasterPlaylist(
      '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,NAME="720p"\n720p.m3u8\n',
      MASTER_URL,
    );
    expect(variants[0]?.url).toBe('https://edge-hls.doppiocdn.org/hls/228796749/master/720p.m3u8');
  });
});

describe('variantRankScore', () => {
  it('picks the source variant over the lower variant the player requested', () => {
    const variants = parseMasterPlaylist(MASTER_BODY, MASTER_URL);
    const ordered = [...variants].sort((a, b) => variantRankScore(b) - variantRankScore(a));
    expect(ordered.map((v) => v.name)).toEqual(['source', '960p', '480p']);
  });

  it('prefers H.264 over AV1 even when AV1 has a higher resolution', () => {
    const h264 = {
      url: 'https://x/1080p.m3u8',
      name: '1080p',
      bandwidth: 4_000_000,
      codecs: 'avc1.4d0028,mp4a.40.2',
      resolution: '1920x1080',
    };
    const av1 = {
      url: 'https://x/source.m3u8',
      name: 'source',
      bandwidth: 8_000_000,
      codecs: 'av01.0.08M.08',
      resolution: '3840x2160',
    };
    expect(variantRankScore(h264)).toBeGreaterThan(variantRankScore(av1));
  });
});

describe('signed variant URLs', () => {
  it('extracts psch and pkey from a captured signed URL', () => {
    const url =
      'https://media-hls.doppiocdn.org/b-hls-18/228796749/228796749_960p.m3u8?playlistType=standard&preferredVideoCodec=h264&psch=v2&pkey=NTK9aqcLmNFMWrpQ';
    expect(parsePkeyFromUrl(url)).toBe('NTK9aqcLmNFMWrpQ');
    expect(parsePschFromUrl(url)).toBe('v2');
  });

  it('reads the accepted pkey from the master playlist header', () => {
    expect(parseMasterPkey(MASTER_BODY)).toEqual({ psch: 'v2', pkey: 'NTK9aqcLmNFMWrpQ' });
  });

  it('appends signing parameters to a variant URL and keeps already-signed URLs', () => {
    const unsigned =
      'https://media-hls.doppiocdn.org/b-hls-18/228796749/228796749.m3u8?playlistType=standard&preferredVideoCodec=h264';
    const signed = signVariantUrl(unsigned, 'NTK9aqcLmNFMWrpQ');
    expect(signed).toBe(
      'https://media-hls.doppiocdn.org/b-hls-18/228796749/228796749.m3u8?playlistType=standard&preferredVideoCodec=h264&psch=v2&pkey=NTK9aqcLmNFMWrpQ',
    );
    expect(signVariantUrl(signed, 'OTHERKEY')).toBe(signed);
  });
});

describe('qualityOptionsForVariants', () => {
  it('lists the selected variant first and uses its resolution for the source variant', () => {
    const variants = parseMasterPlaylist(MASTER_BODY, MASTER_URL);
    const selected = variants[0]!;
    const options = qualityOptionsForVariants(variants, selected);
    expect(options[0]).toMatchObject({
      isBest: true,
      resolution: '1080x1440',
      label: '1080x1440',
      bitrate: 4649779,
    });
    expect(options.map((o) => o.label)).toEqual(['1080x1440', '960p', '480p']);
  });
});
