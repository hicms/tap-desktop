/** Decorative artwork served from /public. The only raw `<img>` in the app: Astryx has no image primitive for static illustrations. */
export function Illustration({src, width, height, alt = ''}: {src: string; width?: number | string; height?: number | string; alt?: string}) {
  return <img src={src} alt={alt} width={width} height={height} draggable={false} />;
}

export type GlyphName =
  | 'arrow-left' | 'arrow-right' | 'chevron-left' | 'chevron-right' | 'check' | 'clock' | 'close' | 'comment' | 'copy' | 'download' | 'edit' | 'engine'
  | 'external' | 'feedback' | 'fit' | 'glossary' | 'info' | 'key' | 'more' | 'mute' | 'paste' | 'plus' | 'settings' | 'sparkle' | 'star' | 'star-fill'
  | 'swap' | 'text-size' | 'trash' | 'volume' | 'zoom-in' | 'zoom-out';

/** Small generated glyph from /public/icons, sized to sit inside Astryx buttons. */
export function Glyph({name, size = 18}: {name: GlyphName; size?: number}) {
  return <Illustration src={`/icons/${name}.png`} width={size} height={size} />;
}
