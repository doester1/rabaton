import { decodeEntities } from './util.mjs';

// Lekki parser RSS 2.0 / Atom bez zależności.

function unwrap(s) {
  const m = s.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return m ? m[1] : decodeEntities(s);
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function tagText(block, name) {
  const re = new RegExp(`<${escapeRe(name)}(?:\\s[^>]*)?>([\\s\\S]*?)</${escapeRe(name)}>`, 'i');
  const m = block.match(re);
  return m ? unwrap(m[1]).trim() : '';
}

export function tagAll(block, name) {
  const re = new RegExp(`<${escapeRe(name)}(?:\\s[^>]*)?>([\\s\\S]*?)</${escapeRe(name)}>`, 'gi');
  return [...block.matchAll(re)].map((m) => unwrap(m[1]).trim()).filter(Boolean);
}

export function tagAttr(block, name, attr) {
  const re = new RegExp(`<${escapeRe(name)}\\b[^>]*?\\b${escapeRe(attr)}="([^"]*)"`, 'i');
  const m = block.match(re);
  return m ? decodeEntities(m[1]) : '';
}

/** Zwraca listę surowych wpisów z kanału. */
export function parseFeed(xml) {
  const isAtom = !/<item[\s>]/i.test(xml) && /<entry[\s>]/i.test(xml);
  const blocks = xml.match(isAtom ? /<entry\b[\s\S]*?<\/entry>/gi : /<item\b[\s\S]*?<\/item>/gi) || [];
  return blocks.map((b) => {
    const link = isAtom
      ? tagAttr(b, 'link', 'href')
      : tagText(b, 'link') || tagAttr(b, 'link', 'href');
    const description = isAtom
      ? tagText(b, 'content') || tagText(b, 'summary')
      : tagText(b, 'content:encoded') || tagText(b, 'description');
    let image =
      tagAttr(b, 'media:content', 'url') ||
      tagAttr(b, 'media:thumbnail', 'url') ||
      tagAttr(b, 'enclosure', 'url');
    if (!image) {
      const img = description.match(/<img[^>]+src="([^"]+)"/i);
      if (img) image = decodeEntities(img[1]);
    }
    return {
      raw: b,
      title: decodeEntities(tagText(b, 'title')),
      link: decodeEntities(link),
      guid: tagText(b, 'guid') || tagText(b, 'id') || link,
      description,
      categories: tagAll(b, 'category'),
      pubDate: tagText(b, 'pubDate') || tagText(b, 'published') || tagText(b, 'updated') || tagText(b, 'dc:date'),
      image,
    };
  });
}
