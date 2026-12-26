// Videos by address (storefront §4): the players that show what a `video_url` setting names. A theme
// loads one only when a shopper asks for it, so that a page makes no request to another company
// before that (storefront §14 Performance).

export interface VideoEmbed {
  /** The player's address, for the `src` of a frame. It starts playing: a shopper asked for it. */
  readonly player: string;
  /** The video's own page, for a link where scripts are off. */
  readonly page: string;
}

const YOUTUBE_ID = /^[\w-]{11}$/;
const VIMEO_ID = /^\d{5,12}$/;

/** The players of a video of YouTube or Vimeo; `null` for an address that names none. */
export function videoEmbed(address: string | null): VideoEmbed | null {
  if (address === null || !URL.canParse(address)) return null;
  const url = new URL(address);
  if (url.protocol !== 'https:') return null;
  const segments = url.pathname.split('/').filter((segment) => segment !== '');
  switch (url.hostname) {
    case 'youtu.be':
    case 'youtube.com':
    case 'www.youtube.com': {
      const id = url.searchParams.get('v') ?? segments.at(-1) ?? '';
      return YOUTUBE_ID.test(id)
        ? {
            // YouTube's own address for a player that sets no cookie before it plays.
            player: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1`,
            page: `https://www.youtube.com/watch?v=${id}`,
          }
        : null;
    }
    case 'vimeo.com':
    case 'player.vimeo.com': {
      const id = segments.findLast((segment) => VIMEO_ID.test(segment));
      return id === undefined
        ? null
        : {
            player: `https://player.vimeo.com/video/${id}?autoplay=1&dnt=1`,
            page: `https://vimeo.com/${id}`,
          };
    }
    default:
      return null;
  }
}
