import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMpvCommand,
  formatCountdownSeconds,
  formatPlayerTime,
  getActiveSkipInterval,
  parseAniSkipIntervals,
  parseM3u8Playlist,
  selectStreamQuality,
} from './aniCore';
import type { StreamSource } from '../types/anime';

test('parseM3u8Playlist parses variants, resolves relative URLs, and sorts descending', () => {
  const sample = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Japanese",DEFAULT=YES,URI="/audio/jp.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480',
    '480/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x1080',
    '//cdn.example.net/streams/1080.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720',
    'https://edge.example.net/720.m3u8',
  ].join('\n');

  const parsed = parseM3u8Playlist(sample, 'https://media.example.net/ep1/master.m3u8?token=abc');
  assert.equal(parsed.audioUrl, 'https://media.example.net/audio/jp.m3u8');
  assert.equal(parsed.variants.length, 3);
  assert.equal(parsed.variants[0].quality, '1080p');
  assert.equal(parsed.variants[0].url, 'https://cdn.example.net/streams/1080.m3u8');
  assert.equal(parsed.variants[1].quality, '720p');
  assert.equal(parsed.variants[2].quality, '480p');
  assert.equal(parsed.variants[2].url, 'https://media.example.net/ep1/480/index.m3u8');
});

test('selectStreamQuality picks exact match, best, or nearest lower fallback', () => {
  const sources: StreamSource[] = [
    { quality: '480p', server: 'kiwi', url: 'https://x/480', referer: '', origin: '', isHls: true },
    { quality: '1080p', server: 'kiwi', url: 'https://x/1080', referer: '', origin: '', isHls: true },
    { quality: '720p', server: 'kiwi', url: 'https://x/720', referer: '', origin: '', isHls: true },
  ];

  assert.equal(selectStreamQuality(sources, 'best')?.quality, '1080p');
  assert.equal(selectStreamQuality(sources, '720p')?.quality, '720p');
  assert.equal(selectStreamQuality(sources, '360p')?.quality, '1080p');
});

test('formatPlayerTime and formatCountdownSeconds render tabular clock values', () => {
  assert.equal(formatPlayerTime(0), '00:00');
  assert.equal(formatPlayerTime(95), '01:35');
  assert.equal(formatPlayerTime(3723), '1:02:03');
  assert.equal(formatCountdownSeconds(185000), '2d 3h');
  assert.equal(formatCountdownSeconds(7320), '2h 2m');
  assert.equal(formatCountdownSeconds(0), 'Airing now');
});

test('parseAniSkipIntervals and getActiveSkipInterval detect active intro window', () => {
  const payload = {
    found: true,
    results: [
      { skipType: 'op', interval: { startTime: 85, endTime: 175 }, episodeLength: 1420 },
      { skipType: 'ed', interval: { startTime: 1310, endTime: 1400 }, episodeLength: 1420 },
    ],
  };

  const intervals = parseAniSkipIntervals(payload);
  assert.equal(intervals.length, 2);
  assert.equal(getActiveSkipInterval(intervals, 40), null);
  assert.equal(getActiveSkipInterval(intervals, 100)?.skipType, 'op');
  assert.equal(getActiveSkipInterval(intervals, 1340)?.skipType, 'ed');
});

test('buildMpvCommand produces valid ani-cli fallback and mpv commands', () => {
  const fallback = buildMpvCommand({
    title: 'Sousou no Frieren',
    episode: 4,
    mode: 'dub',
    quality: '720p',
  });
  assert.equal(fallback, 'ani-cli --dub -q 720p -e 4 "Sousou no Frieren"');

  const direct = buildMpvCommand({
    title: 'Sousou no Frieren',
    episode: 4,
    player: 'mpv',
    source: {
      quality: '1080p',
      server: 'kiwi',
      url: 'https://cdn.example.com/ep4.m3u8',
      referer: 'https://miruro.cx/',
      origin: 'https://miruro.cx',
      isHls: true,
      subtitleUrl: 'https://cdn.example.com/en.vtt',
    },
  });
  assert.ok(direct.includes('--referrer="https://miruro.cx/"'));
  assert.ok(direct.includes('--sub-file="https://cdn.example.com/en.vtt"'));
  assert.ok(direct.includes('--force-media-title="Sousou no Frieren Episode 4"'));
});
