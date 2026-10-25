import { Device } from '@/lib/types';
import { isDeviceOnline } from '@/lib/deviceStatus';
import { Card } from '@/components/ui/card';
import { Activity, AlertTriangle, Droplets, Wifi } from 'lucide-react';

interface SummaryCardsProps {
  devices: Device[];
}

export function SummaryCards({ devices }: SummaryCardsProps) {
  const total = devices.length;
  const bahayaCount = devices.filter(d => d.status === 'bahaya').length;
  const avgLevel = total ? Math.round(devices.reduce((s, d) => s + d.waterLevel, 0) / total) : 0;
  const onlineCount = devices.filter((d) => isDeviceOnline(d)).length;

  const cards = [
    {
      label: 'Titik Pantau',
      value: total,
      icon: Activity,
      accent: 'text-primary',
    },
    {
      label: 'Status Bahaya',
      value: bahayaCount,
      icon: AlertTriangle,
      accent: bahayaCount > 0 ? 'text-status-bahaya animate-pulse-danger' : 'text-muted-foreground',
    },
    {
      label: 'Rata-rata Level',
      value: `${avgLevel} cm`,
      icon: Droplets,
      accent: 'text-status-waspada',
    },
    {
      label: 'Perangkat Online',
      value: `${onlineCount}/${total}`,
      icon: Wifi,
      accent: 'text-primary',
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      {cards.map((c) => (
        <Card key={c.label} className="flex min-w-0 items-center gap-2.5 border-border bg-card p-3 sm:gap-3 sm:p-4">
          <div className={`shrink-0 rounded-lg bg-secondary p-2 ${c.accent} sm:p-2.5`}>
            <c.icon className="h-5 w-5 sm:h-6 sm:w-6" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] leading-tight text-muted-foreground sm:text-xs">{c.label}</p>
            <p className="truncate text-base font-bold tabular-nums text-foreground sm:text-xl">{c.value}</p>
          </div>
        </Card>
      ))}
    </div>
  );
}
