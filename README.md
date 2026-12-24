# [Grainserver] Token Numbering

A Foundry VTT module that numbers copies of the same creature on a scene ("Hyena 1", "Hyena 2"...) with a small
number badge on each token, and can roll each new token's hit points from its formula.

- Foundry VTT v13 with dnd5e 5.x, or v14 with dnd5e 6.x. One release covers both, so test every change on both
  (last on 13.351 with dnd5e 5.3.3 and 14.371 with dnd5e 6.1.2).
- GM-facing guide: [GUIDE.md](GUIDE.md) (shown on the Grainserver module docs site)

## Install

Paste this manifest URL into Foundry's **Install Module** dialog:

```
https://github.com/graindotpy/foundry-token-numbering/releases/latest/download/module.json
```

## How it works

- The number is a token flag, `flags.grainserver-token-numbering.number`.
- Numbering runs on the active GM's client only, on `createToken`, queued per scene (passes for one scene run one
  after another, 50 ms apart), so a batch of tokens or a paste can't produce duplicates.
- `planNumbers` in `scripts/rules.mjs` decides the numbers (pure, unit-tested): tokens are grouped by world actor;
  linked tokens and tokens without an actor are skipped; a group of one isn't numbered unless the "first token too"
  setting is on (or it already has a number); existing numbers stay; on a clash (a pasted copy) the token that was
  already on the scene keeps the number; new numbers continue from the highest on the scene. The name is only
  changed when it is still the actor's prototype token name, with or without a number. On Foundry 14 the token's own
  actor (`delta.name`) gets the new name too, unless the GM renamed that actor.
- HP rolling (setting `rollHP`: `off` / `silent` / `whisper`) rolls `system.attributes.hp.formula` for new unlinked
  NPC tokens and writes `delta.system.attributes.hp.max/value` in the same token update as the number. It skips
  minions (asks `grainserver-minions`' API when active, else the same subtype/feature test), tokens created with
  their own HP delta (pastes), and does nothing while dnd5e's own `autoRollNPCHP` setting is not `no`.
- The badge is a PIXI container added to the Token placeable on `drawToken` / `refreshToken`.

## API

```js
const api = game.modules.get("grainserver-token-numbering").api;
api.numberOf(token);        // number or null
await api.renumber(scene);  // number a scene's tokens now (GM); defaults to the viewed scene
```

## Development

- `npm test` runs the unit tests in `tests/` (Node 22, no install needed).
- `node tests/live/run-live.mjs [instance]` runs the live test on Adam-PC's private Foundry instances
  (FoundryKeeper's `tools/live/fk-live.mjs`; instance `tn1` by default). If `live-test/minions-git` exists, it is
  linked in as `grainserver-minions`, and an unzipped Auto Defeat release in `live-test/auto-defeat` is linked in
  as `auto-defeat`, so the modules are checked together.

## Releases

Every merge to `main` publishes a GitHub release (`.github/workflows/release.yml`): the version is MAJOR.MINOR from
`module.json` plus the workflow run number, and the manifest URL above always points at the latest one.
