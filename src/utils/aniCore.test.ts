import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEpisodeDownloadFilename,
  buildPaginationItems,
  buildSearchCandidates,
  buildStaticEmbedSources,
  clampSeekTime,
  cleanCueText,
  filterStreamSourcesForAdBlock,
  formatCountdownSeconds,
  formatPlayerTime,
  formatRelationBadge,
  getActiveSkipInterval,
  isDownloadSupportedForSource,
  isSafeExternalHttpUrl,
  parseAniSkipIntervals,
  parseM3u8Playlist,
  parseSmartSearchQuery,
  pickBestAnimeSlug,
  rankAnimeSearchResults,
  selectStreamQuality,
  shouldBlockExternalAnchorClick,
  sortAnimeSeasonChain,
} from './aniCore';
import type { AnimeSeasonItem, StreamSource } from '../types/anime';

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

test('buildStaticEmbedSources includes Smashy (Safe) sandbox mirror alongside VidLink, VidSrc, VidRock, and VidNest', () => {
  const tvSources = buildStaticEmbedSources({
    anilistId: 20958,
    episode: 1,
    mode: 'dub',
    format: 'TV',
    mapping: { tmdbId: 1429, mediaType: 'TV', seasonNumber: 2, episodeNumber: 1 },
  });
  assert.equal(tvSources.length, 5);
  assert.equal(tvSources[0].server, 'vidnest');
  assert.equal(tvSources[0].url, 'https://vidnest.fun/anime/20958/1/dub?accent=fe8019');
  assert.equal(tvSources[1].url, 'https://vidlink.pro/tv/1429/2/1?primaryColor=fe8019&autoplay=false');
  assert.equal(tvSources[2].url, 'https://player.smashystream.com/playere.php?tmdb=1429&season=2&episode=1');
  assert.equal(tvSources[2].sandboxSafe, true);
  assert.equal(tvSources[3].url, 'https://vidsrc.to/embed/tv/1429/2/1');
  assert.equal(tvSources[4].url, 'https://vidrock.net/tv/1429/2/1');

  const stringTmdb = buildStaticEmbedSources({
    anilistId: 21,
    episode: 1,
    mode: 'sub',
    format: 'TV',
    mapping: { tmdbId: '37854', mediaType: 'TV', seasonNumber: 1, episodeNumber: 1 },
  });
  assert.equal(stringTmdb.length, 5);
  assert.equal(stringTmdb[0].url, 'https://vidlink.pro/tv/37854/1/1?primaryColor=fe8019&autoplay=false');
  assert.equal(stringTmdb[1].url, 'https://player.smashystream.com/playere.php?tmdb=37854&season=1&episode=1');

  const movieSources = buildStaticEmbedSources({
    anilistId: 21519,
    episode: 1,
    mode: 'sub',
    format: 'MOVIE',
    mapping: { tmdbId: 372058, mediaType: 'MOVIE' },
  });
  assert.equal(movieSources[0].url, 'https://vidlink.pro/movie/372058?primaryColor=fe8019&autoplay=false');
  assert.equal(movieSources[1].url, 'https://player.smashystream.com/playere.php?tmdb=372058');
  assert.equal(movieSources[2].url, 'https://vidsrc.to/embed/movie/372058');

  const fallbackOnly = buildStaticEmbedSources({
    anilistId: 154587,
    episode: 3,
    mode: 'sub',
    mapping: null,
  });
  assert.equal(fallbackOnly.length, 1);
  assert.equal(fallbackOnly[0].server, 'vidnest');
  assert.equal(fallbackOnly[0].isEmbed, true);
  assert.equal(fallbackOnly[0].sandboxSafe, false);
});

test('filterStreamSourcesForAdBlock strictly keeps only sandbox-safe mirrors and native HLS when enabled', () => {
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
    ['vidlink', 'smashystream', 'vidsrc', 'vidrock', 'vidnest']
  );

  const filtered = filterStreamSourcesForAdBlock(sources, true);
  assert.deepEqual(
    filtered.map((s) => s.server),
    ['smashystream']
  );

  const noTmdb = buildStaticEmbedSources({
    anilistId: 154587,
    episode: 1,
    mode: 'sub',
    mapping: null,
  });
  assert.deepEqual(filterStreamSourcesForAdBlock(noTmdb, true), []);

  const hlsSources: StreamSource[] = [
    { quality: '1080p', server: 'gogo', url: 'https://x/1080.m3u8', referer: '', origin: '', isHls: true },
  ];
  assert.equal(filterStreamSourcesForAdBlock(hlsSources, true).length, 1);
});

test('isDownloadSupportedForSource only allows downloads when active server supports it', () => {
  assert.equal(isDownloadSupportedForSource(null), false);

  const embedSource: StreamSource = {
    quality: 'Smashy (Safe)',
    server: 'smashystream',
    url: 'https://player.smashystream.com/playere.php?tmdb=123',
    referer: '',
    origin: '',
    isHls: false,
    isEmbed: true,
    sandboxSafe: true,
  };
  assert.equal(
    isDownloadSupportedForSource(embedSource, { resolutionSupportsDownload: true, hasDownloadProxy: true }),
    false
  );

  const embedWithUrl: StreamSource = {
    ...embedSource,
    downloadUrl: 'https://cdn.example.com/ep1.mp4',
  };
  assert.equal(isDownloadSupportedForSource(embedWithUrl), true);

  const hlsWithoutSupport: StreamSource = {
    quality: '1080p',
    server: 'megaplay',
    url: 'https://cdn.example.com/master.m3u8',
    referer: '',
    origin: '',
    isHls: true,
  };
  assert.equal(
    isDownloadSupportedForSource(hlsWithoutSupport, { resolutionSupportsDownload: false, hasDownloadProxy: true }),
    false
  );
  assert.equal(
    isDownloadSupportedForSource(hlsWithoutSupport, { resolutionSupportsDownload: true, hasDownloadProxy: false }),
    false
  );

  const hlsWithServerSupport: StreamSource = {
    ...hlsWithoutSupport,
    downloadable: true,
  };
  assert.equal(
    isDownloadSupportedForSource(hlsWithServerSupport, { resolutionSupportsDownload: true, hasDownloadProxy: true }),
    true
  );

  const directMp4: StreamSource = {
    quality: '720p',
    server: 'direct',
    url: 'https://cdn.example.com/ep1.mp4',
    referer: '',
    origin: '',
    isHls: false,
  };
  assert.equal(isDownloadSupportedForSource(directMp4), true);
});

test('buildEpisodeDownloadFilename and isSafeExternalHttpUrl sanitize names and reject internal URLs', () => {
  assert.equal(
    buildEpisodeDownloadFilename('Frieren: Beyond/Journey? "Special"', 3, 'sub', '1080p', 'mp4'),
    'Frieren Beyond Journey Special - Ep 3 (SUB 1080p).mp4'
  );
  assert.equal(isSafeExternalHttpUrl('https://cdn.example.com/video.m3u8'), true);
  assert.equal(isSafeExternalHttpUrl('http://127.0.0.1:3000/secret'), false);
  assert.equal(isSafeExternalHttpUrl('http://localhost/admin'), false);
  assert.equal(isSafeExternalHttpUrl('http://169.254.169.254/latest'), false);
  assert.equal(isSafeExternalHttpUrl('file:///etc/passwd'), false);
});

test('shouldBlockExternalAnchorClick blocks external sites and _blank links while allowing same-origin downloads', () => {
  const origin = 'https://marcogamer46.github.io';
  assert.equal(
    shouldBlockExternalAnchorClick({
      href: 'https://asiafilm.org/4/123',
      target: '_blank',
      hasDownload: false,
      currentOrigin: origin,
    }),
    true
  );
  assert.equal(
    shouldBlockExternalAnchorClick({
      href: 'https://evil.example.com/ad',
      target: '',
      hasDownload: false,
      currentOrigin: origin,
    }),
    true
  );
  assert.equal(
    shouldBlockExternalAnchorClick({
      href: '/api/download?url=https%3A%2F%2Fcdn.example.com%2Fep.m3u8',
      target: '',
      hasDownload: true,
      currentOrigin: origin,
    }),
    false
  );
  assert.equal(
    shouldBlockExternalAnchorClick({
      href: 'javascript:window.open("https://evil.example.com")',
      target: '',
      hasDownload: false,
      currentOrigin: origin,
    }),
    true
  );
  assert.equal(
    shouldBlockExternalAnchorClick({
      href: '#top',
      target: '',
      hasDownload: false,
      currentOrigin: origin,
    }),
    false
  );
});

test('sortAnimeSeasonChain deduplicates, marks current season, and sorts chronologically', () => {
  const makeSeason = (
    id: number,
    displayTitle: string,
    relationType: string,
    seasonYear: number | null,
    season: string | null,
    format = 'TV'
  ): AnimeSeasonItem => ({
    id,
    malId: null,
    title: { english: displayTitle, romaji: displayTitle },
    displayTitle,
    coverImage: '',
    bannerImage: null,
    description: '',
    episodes: 12,
    duration: 24,
    status: 'FINISHED',
    seasonYear,
    season,
    format,
    averageScore: 85,
    genres: ['Action'],
    nextAiringEpisode: null,
    trailerUrl: null,
    trailerThumbnail: null,
    relationType,
  });

  const unsorted = [
    makeSeason(99147, 'Attack on Titan Season 3', 'SEQUEL', 2018, 'SUMMER'),
    makeSeason(16498, 'Attack on Titan', 'PREQUEL', 2013, 'SPRING'),
    makeSeason(20958, 'Attack on Titan Season 2', 'SEQUEL', 2017, 'SPRING'),
    makeSeason(20958, 'Attack on Titan Season 2', 'SIDE_STORY', 2017, 'SPRING'),
  ];

  const sorted = sortAnimeSeasonChain(unsorted, 20958);
  assert.deepEqual(
    sorted.map((s) => [s.id, s.relationType]),
    [
      [16498, 'PREQUEL'],
      [20958, 'CURRENT'],
      [99147, 'SEQUEL'],
    ]
  );

  assert.equal(formatRelationBadge('CURRENT', 'TV', true), 'Current');
  assert.equal(formatRelationBadge('SEQUEL', 'TV', false), 'Sequel');
  assert.equal(formatRelationBadge('SEQUEL', 'MOVIE', false), 'Sequel Movie');
  assert.equal(formatRelationBadge('PREQUEL', 'TV', false), 'Prequel');
  assert.equal(formatRelationBadge('SIDE_STORY', 'MOVIE', false), 'Movie');
});



