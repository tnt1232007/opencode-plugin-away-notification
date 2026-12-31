# opencode-plugin-away-notification

An OpenCode V2 plugin that sends one alert to your phone when a chat has stopped, needs you, and got no response in time.

A chat needs you when it:

- asks a question
- waits for an approval
- finished its turn, or stopped with an error

Any of these before the delay is over cancels the alert:

- replying, answering or approving
- stopping the chat
- settling, snoozing, archiving or deleting it in T3 Code
- reading it in T3 Code, for a finished chat only. A question or approval still alerts

T3 Code counts a chat as read while it is open in a focused window, even with nobody at the screen. Lock the PC or switch away from the chat to get the alert, or set `readCancels` to `false`.

A subagent's question counts for the chat that started it. A chat whose subagent still works is not waiting on you.

## Settings

In `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "plugins": [
    {
      "package": "D:/Workspace/opencode-plugin-away-notification",
      "options": {
        "url": "https://apprise.example.com/notify/default",
        "tag": "telegram",
        "delaySeconds": 120,
        "ignoreFinished": ["Homelab triage"]
      }
    }
  ]
}
```

| Option | Default | What it does |
| --- | --- | --- |
| `url` | none | Apprise API `/notify/<key>` endpoint. Without it, alerts are off |
| `tag` | none | Apprise tag that picks the service |
| `delaySeconds` | `120` | How long a chat waits for you before the alert |
| `ignoreFinished` | `[]` | Chat titles that never alert when they finish. Their questions, approvals and errors still do |
| `t3Dir` | `~/.t3` | T3 Code's data folder on this machine, read to find the chat's link and whether you settled or read it |
| `readCancels` | `true` | Reading a finished chat in T3 Code cancels its alert |

The alert holds the question, the command to approve or the end of the reply, so that text goes to the service behind the tag.

A chat started in T3 Code gets an `https://app.t3.codes/threads/...` link, the same one T3's **Copy thread** makes. Phones open it in the T3 app. The plugin finds it in T3's database (read-only), so a T3 update could break it: alerts then arrive without the link, and settling or reading no longer cancels them.

A wait that is open when OpenCode restarts gets no alert.

## Develop

```sh
npm install
npm run typecheck
npm test
```

Bump `VERSION` in `src/index.ts` with each code change, or the running server keeps the old timers and rules.
