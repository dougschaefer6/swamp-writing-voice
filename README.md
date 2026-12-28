# @dougschaefer/writing-voice

Store a personal or organizational writing profile in [Swamp](https://swamp.club).
You choose the voice, tiers, audiences and examples. The model stores versioned
data. The [companion skill](SKILL.md) explains how an agent should apply it.
The registry manifest ships the model. Install the skill separately from this
repository if your agent needs it.

## Methods

The model has three methods. `get` renders the profile defined in the instance's
global arguments, and the other two add material that accumulates alongside it:

| Method | Description | Arguments |
|--------|-------------|-----------|
| `get` | Write the full voice profile to versioned data | None |
| `add-reference` | Store an annotated writing example for pattern-matching | `name` (string), `content` (markdown), optional `metadata` |
| `add-anti-pattern` | Store an anti-pattern with wrong/right examples to steer generation away from a habit | `name` (string), `description`, `wrong`, `right`, `explanation` (strings) |

Voice profiles keep 5 versions and reference documents keep 3, both with infinite lifetime.

## Installation

The extension and its model type install from the swamp registry with one pull:

```bash
swamp extension pull @dougschaefer/writing-voice --json
```

## Setup

Create a separate instance for each voice. For example, this synthetic profile
uses one custom register. You can leave register out or supply your own names
for registers and audience depth levels.

```bash
swamp model create @dougschaefer/writing-voice my-voice --json \
  --global-arg individualName=River --global-arg voiceIdentity=Naturalist \
  --global-arg proseRules="Use common plant names" \
  --global-arg 'tiers=[{"name":"diary","description":"Personal notes","register":"reflective"}]' \
  --global-arg 'documentTypes=[]' --global-arg 'audiences=[]'
swamp model method run my-voice get --json
```

Both names (`individualName` and `organizationName`) and `positioningFramework`
are optional. Existing organization profiles work unchanged. Keep private
material out of tracked definitions. Check your storage and sharing settings
before importing samples.

## Choosing references

Save an example as `reference.json`. Only name and content are required.

```json
{
  "name": "field-note",
  "content": "The first violets came up by the shed.",
  "metadata": {
    "authorship": "synthetic",
    "sourceType": "example",
    "tier": "diary",
    "intent": "describe",
    "approved": true,
    "referencePriority": "low"
  }
}
```

```bash
swamp model method run my-voice add-reference --input-file reference.json --json
swamp data list my-voice --json
```

Each update replaces the entire sample, including metadata. Supply any fields
you want to retain. Consumers should skip samples marked `approved: false`,
match tier, audience and intent, then prefer high over normal over low priority.
Older examples have normal priority and unknown authorship. Approval guides
selection only. It grants no publication rights or access restrictions.

Read `voice-profile` and the latest version of each `reference-*` and
`anti-pattern-*` artifact with `swamp data get my-voice <name> --json`.
Standalone corrections override profile pairs with the same name. Running
`get` refreshes only the profile. The consumer applies these selection rules.

## License

MIT. See [LICENSE](LICENSE.txt).
