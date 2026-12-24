<script lang="ts">
  let { size = 24 }: { size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
  <defs>
    <linearGradient id="cs-g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" style="stop-color: var(--accent-2)" />
      <stop offset="1" style="stop-color: var(--accent-deep)" />
    </linearGradient>
  </defs>
  <rect x="2" y="2" width="60" height="60" rx="16" fill="url(#cs-g)" />
  <rect x="13" y="36" width="38" height="9" rx="4.5" fill="#fff" />
  <rect x="19" y="20" width="26" height="9" rx="4.5" fill="#fff" opacity="0.55" />
  <rect x="34" y="36" width="17" height="9" rx="4.5" fill="#ffe14d" />
</svg>
