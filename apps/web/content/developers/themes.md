# Themes

A theme decides how a store looks. It is React code that renders on our servers, with settings and sections that a merchant changes in the editor. You write it with the theme SDK, try it with the command-line tool `sb-theme`, and send it to us for review.

You need an organization with a partner profile and a development store. Both are free: an owner or administrator adds the profile in the admin under **Develop apps**. The SDK and the tool are not on npm yet: write to support for the packages. Node.js 26 or later runs the tool.

## Start one

```sh
sb-theme init my-theme --name "My theme"
sb-theme dev my-theme
```

`init` copies a small but complete theme: every page a store has, in English and Persian. `dev` shows it in your browser with sample data, and again after each change you save. To see the products of your development store instead, make a publishable key there:

```sh
sb-theme dev my-theme --api {API_URL} --key pk_…
```

## What is in the folder

- `theme.json` has the name and author, and the languages the theme speaks.
- `src/theme.tsx` defines the theme: its settings, style presets, sections and blocks.
- `src/sections/` has a file for each section. A section says what a merchant can set, which data it loads, and how it looks.
- `templates/` says which sections each kind of page starts with.
- `locales/` has every text, one file for each language.
- `manifest.json` describes the theme to the editor. Never edit it: `sb-theme manifest` writes it from the code.

## Rules

Your code runs beside the data of every store, so it may do less than a site of your own. `sb-theme check` says what is wrong, and where:

- It imports only `@sb/theme-sdk`, `@sb/theme-sdk/client`, `react` and `react-dom`.
- It does not use the network, the process or code made from text. Data comes from the loader of a section.
- It has no scripts, frames or HTML of its own. Images, links, prices and rich text have components in the SDK.
- It has no text in the code. Texts are in `locales/`, for every language of the theme.
- Its styles use logical properties, such as `margin-inline-start`, so that they work from right to left.
- A theme is at most 300 files and 1,000,000 bytes, without build output and without dependencies.

What a check cannot see, a person looks at: whether it works with the keyboard and a screen reader, whether contrast is enough, whether sections make sense without data, and whether the code is what it says.

## What merchants change beyond your settings

The editor gives every section and block a **Style** tab: colors, fonts, spacing, borders, shadows and more, for all screens, for tablets and for phones. The platform keeps and writes it, so you have nothing to do and no setting to add for it.

- Render a block with `Block`, so that its frame is there to be styled, measured and moved.
- Mark what shows a setting with `editable('heading')`. Merchants can then write the text on the page, and style that part alone.
- Avoid `!important`: it would win over what the merchant set.

## Send it

Make an [API token](authentication) in your development store with the permissions `themes:read` and `themes:write`, then:

```sh
export SB_API_TOKEN=sbt_…
sb-theme submit my-theme --api {API_URL} --store store_…
```

The theme is checked again when it arrives. Under **Develop apps** you see whether it waits, is under review, was accepted or came back, with what the reviewer wrote. Sending the theme again replaces one that still waits.

We build an accepted theme into the platform. Stores can have it from the release after that.

## Change it later

Raise `version` in `src/theme.tsx` with every submission after an accepted one, by semantic versioning:

- **A patch or minor version** only adds: a new section, or a new setting that is not required. Every store that has the theme gets it by itself.
- **A major version** may remove or change what stores have set. Say in `migrations` how settings and templates of the major before it become those of the new one. A store that updates gets a draft to look at, and publishes it when it is ready.

The check compares your theme with the version we accepted last, and says when a change needs a major version.
