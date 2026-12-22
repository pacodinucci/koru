'use client';

import type { ReactNode } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

type Props = { identity: ReactNode; settings: ReactNode; knowledge: ReactNode };
const triggerClass = 'min-h-7 flex-none rounded-md border-0 px-2.5 py-1 text-sm text-muted-foreground data-[active]:mb-0 data-[active]:bg-background data-[active]:text-foreground data-[active]:shadow-sm';
const panelClass = 'rounded-none border-0 bg-transparent p-0 md:p-0';

export function AgentAdminTabs({ identity, settings, knowledge }: Props) {
  return <Tabs defaultValue="identity" className="space-y-4">
    <TabsList aria-label="Secciones de administración del agente" className="w-fit max-w-full items-center gap-1 rounded-lg bg-[color-mix(in_srgb,var(--brand-600)_14%,white)] p-1">
      <TabsTrigger value="identity" className={triggerClass}>Configuración del asistente</TabsTrigger>
      <TabsTrigger value="settings" className={triggerClass}>Configuración general</TabsTrigger>
      <TabsTrigger value="knowledge" className={triggerClass}>Conocimiento</TabsTrigger>
    </TabsList>
    {/* Keep hidden forms mounted so switching tabs never discards unsaved edits. */}
    <TabsContent value="identity" keepMounted className={panelClass}>{identity}</TabsContent>
    <TabsContent value="settings" keepMounted className={panelClass}>{settings}</TabsContent>
    <TabsContent value="knowledge" keepMounted className={panelClass}><div className="space-y-6">{knowledge}</div></TabsContent>
  </Tabs>;
}
