-- Wikimedia changed Special:FilePath/<file>?width=N to answer 302 to
-- /w/index.php?title=Special:Redirect/file/<file>&width=N on the same host,
-- which then 301s to thumb.wikimedia.org. The image proxies follow one
-- redirect, to a CDN host, so every stored FilePath URL 502'd and the UI
-- fell back to initials. Special:Redirect/file/<file>?width=N 301s straight
-- to the CDN; commonsImageUrl now emits that form. Swap the prefix on rows
-- written before the change. The file name and ?width= query carry over
-- unchanged. Idempotent: rewritten rows no longer match the LIKE.
--
-- Only performers.image_url gets Commons URLs today (Wikidata P18 for
-- theatre cast). venues.photo_url and shows.cover_image_url go through the
-- same allowlist, so they get the same rewrite in case one was set by hand.

UPDATE "performers"
SET "image_url" = 'https://commons.wikimedia.org/wiki/Special:Redirect/file/'
  || substr("image_url", length('https://commons.wikimedia.org/wiki/Special:FilePath/') + 1)
WHERE "image_url" LIKE 'https://commons.wikimedia.org/wiki/Special:FilePath/%';
--> statement-breakpoint
UPDATE "venues"
SET "photo_url" = 'https://commons.wikimedia.org/wiki/Special:Redirect/file/'
  || substr("photo_url", length('https://commons.wikimedia.org/wiki/Special:FilePath/') + 1)
WHERE "photo_url" LIKE 'https://commons.wikimedia.org/wiki/Special:FilePath/%';
--> statement-breakpoint
UPDATE "shows"
SET "cover_image_url" = 'https://commons.wikimedia.org/wiki/Special:Redirect/file/'
  || substr("cover_image_url", length('https://commons.wikimedia.org/wiki/Special:FilePath/') + 1)
WHERE "cover_image_url" LIKE 'https://commons.wikimedia.org/wiki/Special:FilePath/%';
