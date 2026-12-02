# Customer intake through Microsoft Forms — assessment

The idea: send the customer a Microsoft Forms (or Teams) form; their answers
land in the Service Hub automatically.

## How it would work

1. A Microsoft Form with the customer's questions.
2. A Power Automate flow: *When a new response is submitted* → *Get response
   details* → *HTTP* (POST) to a Service Hub intake endpoint, with an API key.
3. The Hub turns the answers into a draft onboarding request that S&B reviews
   and completes.

## What stands in the way

| Constraint | Why it matters here |
|---|---|
| **No repeating groups** in Forms | An operator can have several cell computers, each with several facilities. Forms can only ask a fixed number ("cell computer 1, 2, 3…"). |
| **Weak validation** | Forms can't check a 5-digit operator ID, an IPv4 address, a `;`-separated e-mail list or a lowercase tenant shortname. The Hub would reject or have to fix answers afterwards. |
| **Credentials** | Cell computer passwords and PSP keys would sit in the Forms responses and their Excel file in OneDrive — readable by anyone with access to the form. They must not be collected this way. |
| **Licensing** | The HTTP action in Power Automate is a premium connector (needs a Power Automate Premium licence). |
| **Reachability** | Power Automate runs in Microsoft's cloud, so the Hub must be on a public HTTPS address (the planned AWS deployment), or behind an on-premises data gateway. It can't reach `localhost`. |
| **Two places to maintain** | Every change to an onboarding sheet means changing the Form, the flow mapping and the Hub. |

## Recommendation

Use what the Hub already does: **send the customer an invitation link.**
The administrator creates the user (role Customer / Operator); the Hub gives a
one-time activation link to send by e-mail or Teams. The customer sets a
password and fills the **simple one-page request** — only the fields their
products require, on one page.

For the customer it's the same "click a link and fill in a form" experience,
and it avoids every row in the table above: repeating cell computers and
facilities, the sheets' validation, write-only passwords, saved drafts, and
the answers are directly in the Hub with no flow, licence or mapping.

## If a Form is still wanted

A hybrid works: a short Form for the **first contact only** — company,
contact person, products of interest, country — with no technical data and no
credentials. Power Automate posts it to an intake endpoint that creates a
prospect / draft request, and the Hub then sends the invitation link for the
rest. Building that endpoint is small once the Hub is deployed on a public
address; until then, Forms has nothing to deliver to.
