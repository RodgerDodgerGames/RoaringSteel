// fonts.js
// The game's web fonts and interface icons, served from our own site.
//
// Each import below is a stylesheet from an npm package. Vite copies the
// font files it points to into the build (with hashed names, so browsers
// cache them for good) and bundles the stylesheet with the rest of the CSS.
// Nothing is fetched from Google or a CDN at play time: the page needs no
// extra connections before it can draw, and players' browsers don't report
// to a third party.
//
// The font *slots* (which font each part of the game uses) live in
// roaring-steel.scss, section 5. A font is only downloaded when a page
// actually uses it, and only the character sets (Latin, Latin Extended,
// Vietnamese, ...) its text needs.

// Typefaces from Google Fonts, packaged by Fontsource (SIL Open Font
// License). Each file is one weight, or one weight's italic. Ask only for
// weights the font has: a missing file is a build error, not a silent
// fallback.

// Averia Serif Libre: the body text and the side panel
import '@fontsource/averia-serif-libre/300.css'
import '@fontsource/averia-serif-libre/300-italic.css'
import '@fontsource/averia-serif-libre/400.css'
import '@fontsource/averia-serif-libre/400-italic.css'
import '@fontsource/averia-serif-libre/700.css'
import '@fontsource/averia-serif-libre/700-italic.css'

// Barlow Semi Condensed: labels and buttons
import '@fontsource/barlow-semi-condensed/400.css'
import '@fontsource/barlow-semi-condensed/500.css'
import '@fontsource/barlow-semi-condensed/600.css'
import '@fontsource/barlow-semi-condensed/700.css'

// Libre Baskerville: town names on the map, in capitals
import '@fontsource/libre-baskerville/400.css'
import '@fontsource/libre-baskerville/700.css'

// Oswald: not in use; kept for its is-family-oswald class. The static
// package, not the variable one, because the variable package names the
// family "Oswald Variable" rather than "Oswald".
import '@fontsource/oswald/400.css'
import '@fontsource/oswald/500.css'
import '@fontsource/oswald/600.css'
import '@fontsource/oswald/700.css'

// Rye: the game's name in the top bar (it has one weight)
import '@fontsource/rye/400.css'

// Font Awesome 6 (free): the core rules plus the solid style, which every
// icon in the game uses (`fas` / `fa`). The regular and brands styles aren't
// loaded; an icon written with `far` or `fab` would show as a blank box.
import '@fortawesome/fontawesome-free/css/fontawesome.min.css'
import '@fortawesome/fontawesome-free/css/solid.min.css'
