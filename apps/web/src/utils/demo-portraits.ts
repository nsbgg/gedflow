// Public fictional-character portraits. Only repair the mistaken demo-logo placeholder.
const portraits: Record<string, string> = {
  "Abraham_Simpson": "https://cdn.thesimpsonsapi.com/500/character/6.webp",
  "Bart_Simpson": "https://cdn.thesimpsonsapi.com/500/character/3.webp",
  "Clancy_Bouvier": "https://simpsonswiki.com/wiki/Special:FilePath/Clancy_Bouvier_The_Way_We_Was.png",
  "Homer_Simpson": "https://cdn.thesimpsonsapi.com/500/character/1.webp",
  "Jacqueline_Bouvier": "https://simpsonswiki.com/wiki/Special:FilePath/Jacqueline_Bouvier.png",
  "Lisa_Simpson": "https://cdn.thesimpsonsapi.com/500/character/4.webp",
  "Maggie_Simpson": "https://cdn.thesimpsonsapi.com/500/character/5.webp",
  "Marge_Simpson": "https://cdn.thesimpsonsapi.com/500/character/2.webp",
  "Mona_Simpson": "https://simpsonswiki.com/wiki/Special:FilePath/Mona_Simpson.png",
  "Patty_Bouvier": "https://cdn.thesimpsonsapi.com/500/character/7.webp",
  "Selma_Bouvier": "https://cdn.thesimpsonsapi.com/500/character/8.webp"
};

export function repairDemoPortrait<T extends { id: string; data: Record<string, unknown> }>(person: T): T {
  const portrait = Object.prototype.hasOwnProperty.call(portraits, person.id) ? portraits[person.id] : undefined;
  if (!portrait || person.data.avatar !== '/gf.png') return person;
  const images = Array.isArray(person.data.images) ? person.data.images.map(image =>
    image && typeof image === 'object' && image.src === '/gf.png' ? { ...image, src: portrait } : image) : person.data.images;
  return { ...person, data: { ...person.data, avatar: portrait, images } };
}
