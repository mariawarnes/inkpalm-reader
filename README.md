# InkPalm Reader

An offline, black-and-white reader for DRM-free EPUB books.

## Put it on the InkPalm

The app must be opened from an **https** address once. Browsers only allow offline
installation over https, so `http://192.168.x.x:8080` shows the app but won't keep it offline.

1. On GitHub, create a new public repository, for example `inkpalm-reader`.
2. Upload the *contents* of this `reader` folder only. Don't upload the rest of
   `inkpalm-kindle`: it has a `.env` file for private keys.
3. In the repository: Settings > Pages > Deploy from a branch > `main` > Save.
4. After a minute or two, open `https://YOUR-NAME.github.io/inkpalm-reader/` in Chrome on the InkPalm.
5. Chrome menu > Add to Home screen (or Install app). If the browser has no such option, bookmark it
   and use the **Full screen** button.

The page is public, but your books are not: they stay in the browser on the InkPalm.

## Add books

Download EPUBs on the InkPalm, or copy them over by USB, then tap **Add books**.
Copy-protected books are refused with a message.

## Reading

- Tap right or swipe left: next page. Tap left or swipe right: previous page.
- Tap the middle or the bottom line: menu (contents, text settings, jump 5%).
- **Full screen** hides the browser's address bar. Books open in full screen unless you turn it off.
- Bottom line: page in chapter, then percentage of the book.

Keep your original EPUB files. Clearing the browser's data, or uninstalling the
browser, removes the books and reading positions.

## Changing the app

After editing any file, change `VERSION` in `sw.js`, or the InkPalm keeps the old copy.

Unzipping is done by fflate (MIT licence, in `vendor`).
