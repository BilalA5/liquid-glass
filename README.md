# Liquid glass

A skill that turns HTML into real liquid glass.

```bash
npx skills add BilalA5/liquid-glass
```

Then ask your agent: `/liquid-glass make this toolbar glass`

![Dashboard](images/dashboard.png)

![Phone screens](images/phones.png)

## Performance

The light is traced once per material, then looked up. The glass redraws only when something changes, so a still page draws nothing.

| Page | GPU time per redraw | With a new video frame |
|---|---|---|
| Dashboard | 1.8 ms | 2.4 ms |
| Magnifying lens | 1.1 ms | 1.6 ms |
| Car remote | 0.7 ms | 1.2 ms |

Apple M2, Chrome, 2880 × 1800. A 60 fps frame allows 16.7 ms. With video playing, the dashboard kept the GPU about 17% busy; plain CSS blur took 8%. Not yet tested in Safari, Firefox or on phones.

Everything else is in [SKILL.md](skills/liquid-glass/SKILL.md).
