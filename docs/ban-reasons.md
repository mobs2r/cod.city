# Ban reasons

Shared reason ids for cod.city and gKnuckle. Store the id. The label and the default duration are for people. Do not rename an id.

| Id | Label | Default duration |
| --- | --- | --- |
| `cheating` | Cheating | permanent |
| `exploiting` | Exploiting | permanent |
| `griefing` | Griefing | 1 day |
| `harassment` | Harassment | 7 days |
| `hate_speech` | Hate speech | permanent |
| `impersonation` | Impersonation | 14 days |
| `ban_evasion` | Ban evasion | permanent |
| `underage` | Underage | permanent |
| `spam` | Spam | 1 hour |
| `other` | Other | 1 day |

Each ban may also carry an optional free-text detail of at most **160 characters**. The detail does not replace the id. A longer detail is cut to 160.

cod.city writes the id into the ban row and into the audit log `reason` column. The detail is the audit log `detail` and the ban note.

## gKnuckle report

gKnuckle already files a ban with Omerta as free text:

```http
POST /api/integrations/gknuckle/bans/report
Content-Type: application/json

{ "reason": "speedhack on the bridge", "source": "ulx" }
```

`source` is `ulx`, `sam`, or `gk console`. That free-text `reason` stays. Also send `reason_id` from the table above:

```json
{
  "reason_id": "cheating",
  "reason": "speedhack on the bridge",
  "source": "ulx"
}
```

`reason` is the detail, at most 160 characters. Omerta can keep reading `reason`. `reason_id` is the stable id when the console has one. A report that only has `reason` is still valid.

cod.city's global ban report uses the same pair on `POST /api/integrations/codcity/bans`: `reason_id` plus `reason` text (`source` is `cod.city`). The local ban still stands if Omerta has not shipped that route.
