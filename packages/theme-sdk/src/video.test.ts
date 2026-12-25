import { describe, expect, it } from 'vitest';

import { videoEmbed } from './video.ts';

describe('videoEmbed', () => {
  it.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
  ])('plays %s without cookies', (address) => {
    expect(videoEmbed(address)).toEqual({
      player: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1',
      page: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });
  });

  it.each(['https://vimeo.com/76979871', 'https://player.vimeo.com/video/76979871'])(
    'plays %s without tracking',
    (address) => {
      expect(videoEmbed(address)?.player).toBe(
        'https://player.vimeo.com/video/76979871?autoplay=1&dnt=1',
      );
    },
  );

  it.each([
    null,
    '',
    'http://youtu.be/dQw4w9WgXcQ',
    'https://www.youtube.com/@channel',
    'https://vimeo.com/about',
    'https://evil.example/dQw4w9WgXcQ',
  ])('is none for %j', (address) => {
    expect(videoEmbed(address)).toBeNull();
  });
});
