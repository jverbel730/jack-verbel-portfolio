JACK VERBEL — PORTFOLIO
=======================

Upload the CONTENTS of this folder to the repo root (not the folder itself).

  index.html      home — statement + two project tiles
  watch.html      Movado 2025 case study
  wrench.html     Ingersoll Rand impact wrench case study
  about.html      bio, experience, education
  contact.html    contact details
  styles.css      the whole design system
  site.js         nav hairline + scroll reveals
  viewer.js       full-screen image viewer on the case studies
  colourways.js   A–D colourway switcher on the watch page
  explode.js      3D watch: scroll tour on /watch, "Spin it" block on home
  clock.js        live HUGO dial in the footer (New Jersey time) + tab icon
  cad.js          SolidWorks-style crosshair cursor (mouse/trackpad only)
  tee.js          Project Glide card: press it to tee off
  trigger.js      wrench page: hold to pull the trigger (sound + shake)
  blueprint.js    Blueprint mode: the nav switch that redraws the site as an
                  engineering drawing (traced line work, border, balloons,
                  title block, line-drawing 3D). Off by default; ?blueprint=1
  vercel.json     clean URLs (/watch instead of /watch.html)
  assets/         every image and the assembly video
                  (og-*.jpg are the 1200x630 link-preview images)

The pages are GENERATED. Do not hand-edit the HTML — edit build.py in the
project root and re-run `python3 build.py`, or the next build will overwrite
your changes. Copy and structure both live in that one file.

Fonts load from Google Fonts (Space Grotesk + Space Mono). The only other
outside request is Blueprint mode's title block reading the last three commits
from the public GitHub API, and only while that mode is on.
