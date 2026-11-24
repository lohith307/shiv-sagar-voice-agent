---
name: "Shiv Sagar Voice Agent"
description: "Warm, culturally vibrant restaurant dining and conversational voice reservation design system."
---

## Overview

The Shiv Sagar design system delivers a warm, hospitality-focused digital presence tailored for Indian fine-casual dining and rapid voice-assisted reservations. Combining editorial warmth with high-utility conversational interaction, the interface pairs timeless hospitality with an intuitive voice agent experience.

## Colors

The palette is rooted in culinary heritage and accessible clarity:
- **Saffron (`#E65100`):** Signature brand color for primary actions, recording indicators, and audio waves.
- **Charcoal (`#1F1F1F`):** Deep, legible tone for typography and key contrast elements.
- **Off-White (`#FAFAFA`):** Warm, inviting surface background that avoids clinical glare.
- **Warm Gold (`#FFB300`):** Interactive chips, secondary highlights, and category badges.
- **Success Green (`#2E7D32`):** Ticket confirmation accents, positive statuses, and verified bookings.

```yaml
colors:
  saffron: "#E65100"
  charcoal: "#1F1F1F"
  off-white: "#FAFAFA"
  warm-gold: "#FFB300"
  success-green: "#2E7D32"
  white: "#FFFFFF"
  light:
    primary: "#E65100"
    on-primary: "#1B1B1B"
    surface: "#FAFAFA"
    on-surface: "#1F1F1F"
    surface-container: "#FFFFFF"
    on-surface-container: "#1F1F1F"
    outline: "#E0E0E0"
  dark:
    primary: "#FF8F00"
    on-primary: "#1F1F1F"
    surface: "#1F1F1F"
    on-surface: "#FAFAFA"
    surface-container: "#2D2D2D"
    on-surface-container: "#FAFAFA"
    outline: "#424242"
```

## Typography

This system features a high-character pairing:
- **Merriweather:** Editorial serif for restaurant branding, hero headers, section titles, and ticket vouchers.
- **Inter:** Highly legible, clean grotesque sans-serif for transcripts, chat bubbles, metadata, and buttons.

```yaml
typography:
  display-lg:
    fontFamily: "Merriweather"
    fontSize: 40px
    fontWeight: 700
    lineHeight: 48px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Merriweather"
    fontSize: 30px
    fontWeight: 700
    lineHeight: 38px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Merriweather"
    fontSize: 32px
    fontWeight: 700
    lineHeight: 40px
    letterSpacing: -0.25px
  headline-lg-mobile:
    fontFamily: "Merriweather"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 32px
    letterSpacing: 0px
  headline-md:
    fontFamily: "Merriweather"
    fontSize: 22px
    fontWeight: 700
    lineHeight: 28px
  headline-sm:
    fontFamily: "Merriweather"
    fontSize: 18px
    fontWeight: 700
    lineHeight: 24px
  body-lg:
    fontFamily: "Inter"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
  body-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
  body-sm:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
  label-lg:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.1px
  label-md:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.2px
```

## Layout & Spacing

Layout adheres to an 8px grid scale with an ergonomic thumb-zone focus for mobile voice interaction.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 48px
  page-margin: 20px
```

## Elevation & Depth

Surfaces employ subtle ambient elevation to elevate chat overlays and floating action triggers:
- **FAB Shadow:** Saffron-tinted subtle spread `0 8px 24px rgba(230, 81, 0, 0.28)`.
- **Card Depth:** Crisp borders combined with soft drop shadow `0 4px 16px rgba(0, 0, 0, 0.06)`.
- **Chat Bubbles:** Layered white cards on `#FAFAFA` with 1px border `rgba(0,0,0,0.06)` for maximum crispness.

## Shapes

Shapes communicate organic friendliness with generous radii.

```yaml
rounded:
  sm: 6px
  DEFAULT: 12px
  md: 16px
  lg: 20px
  xl: 28px
  full: 9999px
```

## Motion & Micro-interaction

Micro-interactions are snappy and informative:
- Floating action button pulse on standby.
- Smooth audio waveform bars with rhythmic height animation during recording.
- Spring-like transition when reservation confirmation slips into view.

```yaml
motion:
  state-change:
    duration: 150ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 250ms
    delay: 0ms
    timingFunction: cubic-bezier(0.16, 1, 0.3, 1)
  surface-exit:
    duration: 180ms
    delay: 0ms
    timingFunction: cubic-bezier(0.4, 0, 1, 1)
```

## Voice & Content Strategy

The voice of Shiv Sagar is gracious, prompt, and hospitable. Copy prioritizes clarity, reassurance regarding privacy ("Audio isn't stored"), and swift confirmation.
