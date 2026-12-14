# Pluto VFX Suite v2.0 — Figma Design System Spec

## 1. Visual Philosophy
- **Dark Studio Precision**: Inspired by Figma Desktop, DaVinci Resolve, and Linear. Low-glare slate surfaces eliminate visual fatigue during color/compositing sessions.
- **2-Column App Shell**: Fixed `224px` left navigation rail + flexible right workspace + docked bottom console drawer.
- **Direct Manipulation**: Every file/folder field is an interactive rounded dropzone that highlights on drag-over, paired with clean pill browse actions.

## 2. Color Tokens
| Token | Hex | Usage |
| :--- | :--- | :--- |
| `--bg-canvas` | `#0C0F16` | Window outer canvas |
| `--bg-sidebar` | `#10141E` | Left navigation rail |
| `--bg-surface` | `#161C28` | Config cards & console container |
| `--bg-surface-hover` | `#1E2636` | Hover state for cards & secondary pills |
| `--bg-input` | `#0E121B` | Dropzones, text inputs, console log body |
| `--border-subtle` | `#232C3F` | 1px card & divider hairlines |
| `--border-active` | `#3B4B6B` | Active input / hover borders |
| `--text-primary` | `#F1F5F9` | Titles & primary values |
| `--text-secondary` | `#94A3B8` | Field labels & descriptions |
| `--text-muted` | `#64748B` | Placeholders & metadata |
| `--accent-keying` | `#10B981` | Module 1: 4K 绿幕精抠 (Emerald) |
| `--accent-shadow` | `#3B82F6` | Module 2: 3D 透视阴影 (Cobalt) |
| `--accent-ao` | `#8B5CF6` | Module 3: Contact AO (Violet) |
| `--accent-normal` | `#F59E0B` | Module 4: Normal & Depth / Local GPU 10-bit (Amber) |
| `--accent-danger` | `#EF4444` | Stop / Error state (Rose) |

## 3. Typography & Radius Scale
- **Font Family**: `Microsoft YaHei UI, Segoe UI` (UI), `Consolas` (Console logs & numeric readouts)
- **Scale**: Page Title `18px Bold` · Section `13px SemiBold` · Body `12.5px` · Micro/Hint `11px`
- **Corner Radius**: Cards `12px` · Dropzones & Buttons `8px` · Nav Pills & Badges `8px` · Progress Bar `4px`
- **Spacing**: `8px` base grid (`16px` card padding, `12px` stack gap, `20px` page margin)
