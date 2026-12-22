'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useToast } from '@/components/ui/toast';

export function AgentEventToast({ saved, error }: { saved?: boolean; error?: string }) {
  const { toast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (!saved && !error) { handled.current = null; return; }
    const key = JSON.stringify([saved, error, searchParams.toString()]);
    if (handled.current === key) return;
    handled.current = key;
    if (error) toast(`${error}. Recarga la página antes de reintentar.`, 'error');
    else toast('Cambios guardados.', 'success');
    const params = new URLSearchParams(searchParams.toString());
    params.delete('saved');
    params.delete('error');
    router.replace(params.size ? `${pathname}?${params}` : pathname, { scroll: false });
  }, [saved, error, toast, router, pathname, searchParams]);

  return null;
}
