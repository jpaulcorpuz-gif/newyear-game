# Don't Think Like the Host

A New Year party game. The host asks opinion questions; the host and each player answer on their phones at the same time. An answer **different** from the host's is worth 100 points. Ties are broken by fewer matches with the host, and the top 6 win prizes.

| Screen | Link |
|---|---|
| Players | https://jpaulcorpuz-gif.github.io/newyear-game/ |
| Host (PIN) | https://jpaulcorpuz-gif.github.io/newyear-game/?view=host |
| TV | https://jpaulcorpuz-gif.github.io/newyear-game/?view=board |

## How it works

- `index.html`, `style.css`, `app.js`: all three screens, served by GitHub Pages. Pushing to `main` updates the site. After changing the CSS or JS, raise the `?v=` number in `index.html` so phones load the new files.
- `config.js`: the database address and its public key.
- `supabase/schema.sql`: the game rules and storage (Supabase Postgres). The page can only call `game_call()`; host picks are not sent to phones or the TV before a question is revealed. Editing this file does not change the live database: apply the change there too.
- Questions and the host PIN are only in the database, not in this repository.

## Run it locally

```
npm install
npm test
npm run preview
```

The preview uses a temporary database at http://localhost:8788 (host PIN `test-pin-only`).
