# Skills Hub v1.2.0

[Chinese](README.zh.md)

Published on November 29, 2026. [GitHub release](https://github.com/qufei1993/skills-hub/releases/tag/v1.2.0).

> **Known issue** In v1.2.0, running an update once could leave a scheduled task active while automatic updates appeared off. The checked count could show the entire queue before it finished.

## Features and improvements

| Topic | User-visible changes | Details and pull requests |
| --- | --- | --- |
| Device sync scope | Choose all Skills, exclude selected Skills, or sync only a selection on each computer. Existing copies stay on both sides when excluded. | [#223](https://github.com/qufei1993/skills-hub/pull/223) |
| Switching modes | Each computer remembers its inclusion and exclusion lists separately when you switch modes. | [#223](https://github.com/qufei1993/skills-hub/pull/223) |
| Sync settings | Expand settings to the full window and combine text search with multiple tags to find Skills. | [#223](https://github.com/qufei1993/skills-hub/pull/223) |
| Conflict resolution | Apply one choice to a batch of conflicts to keep the local or repository versions. | [#223](https://github.com/qufei1993/skills-hub/pull/223) |
| Tool support | Use 18 additional built-in tools with bundled icons, bringing the total to 66. | [#223](https://github.com/qufei1993/skills-hub/pull/223) |
| Tool management | Open directly on enabled tools, filter the list, and expand a tool to see its directories. | [#223](https://github.com/qufei1993/skills-hub/pull/223) |
| Tags | Click a tag’s Skill count to see its matching entries in My Skills. | [#223](https://github.com/qufei1993/skills-hub/pull/223) |
| Recycle bin | Copy the confirmation phrase when emptying the recycle bin. | [#223](https://github.com/qufei1993/skills-hub/pull/223) |

## Bug fixes

| Problem | Issue | Pull request | Details |
| --- | --- | --- | --- |
| Sync reconciles duplicate installations of the same local Skill while preserving the installed path and tool bindings. | — | [#223](https://github.com/qufei1993/skills-hub/pull/223) | — |
| Skills from different Git repositories or subpaths can be selected separately even when their files match. | — | [#223](https://github.com/qufei1993/skills-hub/pull/223) | — |
| Finishing conflict resolution now also syncs pending uploads and downloads. | — | [#223](https://github.com/qufei1993/skills-hub/pull/223) | — |
| Same-named Skills from different repositories can be installed separately, with the original name and source visible in the library. | — | [#222](https://github.com/qufei1993/skills-hub/pull/222) | — |
| Linux x64 and ARM64 AppImages and the on-demand CLI now run on Ubuntu 22.04 (glibc 2.35). The `.deb` packages require Ubuntu 24.04 or a compatible distribution. | — | [#225](https://github.com/qufei1993/skills-hub/pull/225) | — |
| Desktop icons now have consistent transparent margins. | — | [#221](https://github.com/qufei1993/skills-hub/pull/221) | — |

See the [changelog](../../../CHANGELOG.md#120) for the full list of changes.
