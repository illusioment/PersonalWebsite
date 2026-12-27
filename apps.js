/* ============================================================
   THIS FILE IS YOUR WHOLE APP LIST.
   To add an app later, add one entry to "apps" and save.
   You never need to touch index.html.

   Each app:
     name      what the card is called
     desc      one sentence about it
     category  the id of one of the categories below
     url       where it lives, e.g. "games/my-game/" (a folder next
               to this file) or a full https:// address
     status    optional short label, e.g. "new" or "beta"

   To add a section, add a line to "categories" with a new id.
   ============================================================ */
window.HUB = {
  title: "App Hub",
  tagline: "Everything I build, running in your browser. Nothing to download.",

  categories: [
    { id: "games",       name: "Games",       blurb: "Things to play." },
    { id: "tools",       name: "Tools",       blurb: "Things that get a job done." },
    { id: "cards",       name: "Trading Cards", blurb: "Track what cards are worth, and make your own." },
    { id: "corner",      name: "Karly & Andrew's Corner", blurb: "Things we made for the two of us." },
    { id: "todo",        name: "My To-Do List", blurb: "What I'm doing next. Private." },
    { id: "education",   name: "Education",   blurb: "Courses I'm working through, with notes, quizzes and calculators." },
    { id: "brain",       name: "Brain",       blurb: "Ideas and study notes. Private." },
    { id: "projects",    name: "Projects",    blurb: "Bigger builds, tracked from plan to done." },
    { id: "work",        name: "Work",        blurb: "Apps built for the day job." },
    { id: "horseshoe",   name: "Horseshoe",   blurb: "For the shop floor." },
    { id: "experiments", name: "Experiments", blurb: "Half-finished ideas and odd prototypes." }
  ],

  apps: [
    { name: "Weekly Menu", desc: "Pick this week's dinners, see the nutrition, and get one shopping list.", category: "corner", url: "corner/menu/", status: "new" },
    { name: "Tank Arena", desc: "Drive a tank through ricochet-shell missions, or build one from a points budget and send it into the league.", category: "games", url: "games/tank-arena/", status: "new" },
    { name: "Card Tracker", desc: "Scan Pokémon, Yu-Gi-Oh! and Magic cards with your phone, track what your collection is worth, and follow the market.", category: "cards", url: "tools/card-market/", status: "live data" },
    { name: "Card Maker", desc: "Design a custom trading card with your own art, moves and foil finish, then download it.", category: "cards", url: "cards/card-maker/", status: "new" },

    { name: "Homelab Tracker", desc: "The plan for hosting this site and our files at home: parts, budget, setup checklist and a networking primer.", category: "projects", url: "projects/homelab/", status: "new" },

    // Work tools live on a separate password-protected site.
    { name: "Work Site", desc: "Private work tools, behind a password.", category: "work", url: "https://personalwebsitework.netlify.app/", status: "private", external: true },

    { name: "Derivatives Course", desc: "Futures, forwards, options and swaps in twelve modules, ending on the metals desk. Lessons, quizzes and five calculators.", category: "education", url: "education/derivatives/", status: "new" },
    // Private notes live on the password-protected site.
    { name: "Options as Insurance", desc: "Private note on using options as price insurance. Behind a password.", category: "education", url: "https://personalwebsitework.netlify.app/notes/options-as-insurance/", status: "private", external: true },

    // The Brain and the notes are their own module, apart from the work site.
    { name: "Brain", desc: "The ideas from my conversations with Claude, and how they connect. Behind a password.", category: "brain", url: "https://personalwebsitework.netlify.app/brain/", status: "private", external: true },
    { name: "Study Notes", desc: "Private notes that go with the courses. Behind a password.", category: "brain", url: "https://personalwebsitework.netlify.app/notes/", status: "private", external: true },

    { name: "To-Do List", desc: "Loose to-dos and projects with their steps. Behind a password.", category: "todo", url: "https://personalwebsite-desk.netlify.app/todo/", status: "private", external: true },

    // Horseshoe is its own module too: production and the time clock.
    { name: "Horseshoe", desc: "Production and the time clock. Sign-in required.", category: "horseshoe", url: "https://personalwebsitework.netlify.app/horseshoe/", status: "private", external: true },

    // The storefront draft lives on the password-protected site.
    { name: "Pottery Storefront", desc: "Draft website for handmade crystalline pottery, with an order form. Sign-in required.", category: "experiments", url: "https://personalwebsite-desk.netlify.app/pottery/", status: "private", external: true },

    // Copy this line, remove the two slashes, and fill it in:
    // { name: "My App", desc: "What it does in one sentence.", category: "tools", url: "tools/my-app/", status: "new" },
  ]
};
