@AGENTS.md

# Only for Claude Code

- The project rules are in `AGENTS.md` (imported above). Change them there, not here.
- Keep `claude-feed.json` (ignored by Git) updated while you work: it is what the Claude widget shows ("waiting for you"
  items of kind `question` also raise a notification).
  Format: `{updatedAt, status:{state,text,since}, items:[{id,time,kind,title,text,chatId?}]}`.
