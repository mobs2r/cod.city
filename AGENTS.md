# Local working copy

On this Windows instance, use `D:/cod-city-repo` as the canonical cod.city code checkout. Keep all new local
work, generated files, tests, screenshots, logs and repository backups on D:.
The older OneDrive/C: workspace and `D:/cod-city` source snapshot are recovery
copies; do not use them for new edits or deployments.

Local game data remains in `D:/cod-city/.runtime`, linked as this checkout's
`.runtime`. Do not commit disc images, extracted game assets, private settings
or credentials. Run `Start-Local.ps1` for the existing prepared local build;
the older extraction launchers are not the normal development entry point.

Deploy code from `mobs2r/cod.city`, branch `main`. Preserve the one unified game
identity and shared player-facing inventories. Do not overwrite concurrent edits.
Other hosts and self-hosted forks can choose their own working directory.
