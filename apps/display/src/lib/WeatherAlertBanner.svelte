<script lang="ts">
  import { onMount } from 'svelte';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { WEATHER_ALERTS_PLUGIN_ID } from '@lensing/types';
  import type { WeatherAlertsData } from '@lensing/types';
  import { getChannelData } from './stores/dataBusStore';
  import { visibleAlerts, formatAlertUntil } from './weather-alerts';

  /** Night mode: tone the banner down unless the top alert is Extreme */
  let { dim = false }: { dim?: boolean } = $props();

  const alertsStore = getChannelData(WEATHER_ALERTS_PLUGIN_ID);

  // Tick so the banner clears itself once the alert ends
  let now = $state(new Date());
  onMount(() => {
    const timer = setInterval(() => {
      now = new Date();
    }, 60_000);
    return () => clearInterval(timer);
  });

  const alerts = $derived(
    visibleAlerts(($alertsStore as WeatherAlertsData | null)?.alerts ?? [], now)
  );
  const top = $derived(alerts[0]);
  const more = $derived(alerts.length - 1);
  const urgent = $derived(top?.severity === 'Extreme' || top?.severity === 'Severe');
  const dimmed = $derived(dim && top?.severity !== 'Extreme');
</script>

{#if top}
  <div
    class="alert-banner"
    class:alert-banner--urgent={urgent}
    class:alert-banner--dim={dimmed}
    role="alert"
  >
    <TriangleAlert size={28} aria-hidden="true" />
    <span class="alert-banner__text">
      <strong class="alert-banner__event">{top.event}</strong>
      <span class="alert-banner__until">
        {formatAlertUntil(top, now)}{#if more > 0}<span class="alert-banner__more"
            >&nbsp;· +{more} more</span
          >{/if}
      </span>
    </span>
  </div>
{/if}

<style>
  /* Compact card in the header row's left corner; capped short of the centered clock */
  .alert-banner {
    position: fixed;
    top: 22px;
    left: var(--space-4, 16px);
    max-width: calc(50% - 140px);
    z-index: 10000;
    display: flex;
    align-items: center;
    gap: var(--space-3, 12px);
    padding: 10px var(--space-4, 16px);
    box-sizing: border-box;
    border-radius: 10px;
    background: var(--ember, hsl(28, 90%, 60%));
    color: var(--void, hsl(240, 8%, 4%));
    line-height: 1.15;
  }

  .alert-banner--urgent {
    background: hsl(0, 78%, 40%);
    color: hsl(0, 0%, 98%);
  }

  .alert-banner--dim {
    filter: brightness(0.4);
  }

  .alert-banner :global(svg) {
    flex-shrink: 0;
  }

  .alert-banner__text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .alert-banner__event,
  .alert-banner__until {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .alert-banner__event {
    font-size: 1.375rem;
    font-weight: var(--weight-bold, 700);
  }

  .alert-banner__until {
    font-size: 1.0625rem;
    font-weight: var(--weight-medium, 500);
  }

  .alert-banner__more {
    font-weight: var(--weight-semi, 600);
  }
</style>
