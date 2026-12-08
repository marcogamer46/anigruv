import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPaginationItems,
  buildSearchCandidates,
  buildStaticEmbedSources,
  clampSeekTime,
  cleanCueText,
  filterStreamSourcesForAdBlock,
  formatCountdownSeconds,
  formatPlayerTime,
  getActiveSkipInterval,
  parseAniSkipIntervals,
  parseM3u8Playlist,
  parseSmartSearchQuery,
  pickBestAnimeSlug,
  rankAnimeSearchResults,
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
    { quality: '480p', server: 'gogo', url: 'https://x/480', referer: '', origin: '', isHls: true },
    { quality: '1080p', server: 'gogo', url: 'https://x/1080', referer: '', origin: '', isHls: true },
    { quality: '720p', server: 'gogo', url: 'https://x/720', referer: '', origin: '', isHls: true },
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

test('buildSearchCandidates and pickBestAnimeSlug match base season and dub cleanly', () => {
  const queries = buildSearchCandidates('Frieren: Beyond Journey’s End', 'Sousou no Frieren');
  assert.ok(queries.includes('Frieren'));
  assert.ok(queries.includes('Sousou no Frieren'));

  const candidates = [
    { slug: 'frieren-beyond-journey-s-end-season-2', title: 'Frieren: Beyond Journey’s End Season 2' },
    { slug: 'sousou-no-frieren-mini-anime', title: 'Sousou no Frieren Mini Anime' },
    { slug: 'frieren-beyond-journey-s-end', title: 'Frieren: Beyond Journey’s End' },
    { slug: 'frieren-beyond-journey-s-end-dub', title: 'Frieren: Beyond Journey’s End (Dub)' },
  ];

  assert.equal(
    pickBestAnimeSlug(candidates, 'Frieren: Beyond Journey’s End', 'sub')?.slug,
    'frieren-beyond-journey-s-end'
  );
  assert.equal(
    pickBestAnimeSlug(candidates, 'Frieren: Beyond Journey’s End', 'dub')?.slug,
    'frieren-beyond-journey-s-end-dub'
  );
});

test('clampSeekTime skips forward/back 10s and clamps within media bounds', () => {
  assert.equal(clampSeekTime(35, 10, 1440), 45);
  assert.equal(clampSeekTime(35, -10, 1440), 25);
  assert.equal(clampSeekTime(4, -10, 1440), 0);
  assert.equal(clampSeekTime(1435, 10, 1440), 1440);
  assert.equal(clampSeekTime(12, 10, 0), 22);
});

test('cleanCueText strips VTT formatting tags and decodes entities', () => {
  assert.equal(cleanCueText('<b>Beyond Journey&#39;s End</b>'), "Beyond Journey's End");
  assert.equal(cleanCueText('<i>Line 1</i>\n<c.yellow>Line 2 &amp; More</c>'), 'Line 1\nLine 2 & More');
  assert.equal(cleanCueText(''), '');
});

test('parseSmartSearchQuery expands anime aliases and extracts inline filters', () => {
  const jjk = parseSmartSearchQuery('jjk');
  assert.equal(jjk.expandedQuery, 'Jujutsu Kaisen');

  const filtered = parseSmartSearchQuery('aot 2013 genre:action movie');
  assert.equal(filtered.expandedQuery, 'Attack on Titan');
  assert.equal(filtered.year, 2013);
  assert.equal(filtered.genre, 'Action');
  assert.equal(filtered.format, 'MOVIE');
});

test('rankAnimeSearchResults ranks exact, typo, and TV results ahead of spin-offs', () => {
  const sample = [
    {
      displayTitle: 'Frieren Mini Anime',
      title: { english: 'Frieren Mini Anime', romaji: 'Sousou no Frieren Mini' },
      format: 'ONA',
      averageScore: 70,
      seasonYear: 2023,
    },
    {
      displayTitle: 'Frieren: Beyond Journey’s End',
      title: { english: 'Frieren: Beyond Journey’s End', romaji: 'Sousou no Frieren' },
      format: 'TV',
      averageScore: 92,
      seasonYear: 2023,
    },
  ];
  const ranked = rankAnimeSearchResults(sample, 'friren');
  assert.equal(ranked[0].displayTitle, 'Frieren: Beyond Journey’s End');
});

test('buildPaginationItems formats numbered page windows and ellipses cleanly', () => {
  assert.deepEqual(buildPaginationItems(1, 1), [1]);
  assert.deepEqual(buildPaginationItems(2, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(buildPaginationItems(1, 20), [1, 2, 3, 4, 'ellipsis', 20]);
  assert.deepEqual(buildPaginationItems(10, 20), [1, 'ellipsis', 9, 10, 11, 'ellipsis', 20]);
  assert.deepEqual(buildPaginationItems(20, 20), [1, 'ellipsis', 17, 18, 19, 20]);
});

test('buildStaticEmbedSources prioritizes VidLink, VidSrc, and VidRock ahead of VidNest fallback', () => {
  const tvSources = buildStaticEmbedSources({
    anilistId: 20958,
    episode: 1,
    mode: 'dub',
    format: 'TV',
    mapping: { tmdbId: 1429, mediaType: 'TV', seasonNumber: 2, episodeNumber: 1 },
  });
  assert.equal(tvSources.length, 4);
  assert.equal(tvSources[0].url, 'https://vidlink.pro/tv/1429/2/1?primaryColor=fe8019&autoplay=false');
  assert.equal(tvSources[1].url, 'https://vidsrc.to/embed/tv/1429/2/1');
  assert.equal(tvSources[2].url, 'https://vidrock.net/tv/1429/2/1');
  assert.equal(tvSources[3].url, 'https://vidnest.fun/anime/20958/1/dub?accent=fe8019');

  const stringTmdb = buildStaticEmbedSources({
    anilistId: 21,
    episode: 1,
    mode: 'sub',
    format: 'TV',
    mapping: { tmdbId: '37854', mediaType: 'TV', seasonNumber: 1, episodeNumber: 1 },
  });
  assert.equal(stringTmdb.length, 4);
  assert.equal(stringTmdb[0].url, 'https://vidlink.pro/tv/37854/1/1?primaryColor=fe8019&autoplay=false');
  assert.equal(stringTmdb[1].url, 'https://vidsrc.to/embed/tv/37854/1/1');

  const movieSources = buildStaticEmbedSources({
    anilistId: 21519,
    episode: 1,
    mode: 'sub',
    format: 'MOVIE',
    mapping: { tmdbId: 372058, mediaType: 'MOVIE' },
  });
  assert.equal(movieSources[0].url, 'https://vidlink.pro/movie/372058?primaryColor=fe8019&autoplay=false');
  assert.equal(movieSources[1].url, 'https://vidsrc.to/embed/movie/372058');

  const fallbackOnly = buildStaticEmbedSources({
    anilistId: 154587,
    episode: 3,
    mode: 'sub',
    mapping: null,
  });
  assert.equal(fallbackOnly.length, 1);
  assert.equal(fallbackOnly[0].server, 'vidnest');
  assert.equal(fallbackOnly[0].isEmbed, true);
});

test('filterStreamSourcesForAdBlock hides popup-ad mirrors and prioritizes VidNest when enabled', () => {
  const sources = buildStaticEmbedSources({
    anilistId: 154587,
    episode: 1,
    mode: 'sub',
    format: 'TV',
    mapping: { tmdbId: 209867, mediaType: 'TV', seasonNumber: 1, episodeNumber: 1 },
  });

  const unfiltered = filterStreamSourcesForAdBlock(sources, false);
  assert.deepEqual(
    unfiltered.map((s) => s.server),
    ['vidlink', 'vidsrc', 'vidrock', 'vidnest']
  );

  const filtered = filterStreamSourcesForAdBlock(sources, true);
  assert.deepEqual(
    filtered.map((s) => s.server),
    ['vidnest', 'vidlink']
  );

  const hlsSources: StreamSource[] = [
    { quality: '1080p', server: 'gogo', url: 'https://x/1080.m3u8', referer: '', origin: '', isHls: true },
  ];
  assert.equal(filterStreamSourcesForAdBlock(hlsSources, true).length, 1);
});


