'use client';

import { useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Send, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

export type SendMessage = (message: { text: string }) => void | Promise<void>;

type ComposerProps = {
  /** `sendMessage` from `useChat`. */
  sendMessage: SendMessage;
  /** Disabled when the document isn't ready or a response is streaming. */
  disabled?: boolean;
  /** Whether a response is currently streaming (shows the stop button). */
  streaming?: boolean;
  /** `stop` from `useChat`. */
  onStop?: () => void | Promise<void>;
};

/**
 * Chat composer. Enter sends, Shift+Enter inserts a newline. Input is
 * trimmed; empty input is ignored. Disabled while not ready or streaming.
 */
export function Composer({
  sendMessage,
  disabled = false,
  streaming = false,
  onStop,
}: ComposerProps) {
  const [value, setValue] = useState('');

  function submit() {
    const text = value.trim();

    if (text.length === 0 || disabled) {
      return;
    }

    void sendMessage({ text });
    setValue('');
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  }

  const canSend = !disabled && value.trim().length > 0;

  return (
    <form
      className="mx-auto w-full max-w-3xl"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="rounded-xl border bg-card p-2">
        <Textarea
          aria-label="Pertanyaan"
          placeholder="Tanya apa saja tentang dokumen ini…"
          value={value}
          disabled={disabled}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={handleKeyDown}
          className="min-h-16 resize-none border-0 bg-transparent p-2 shadow-none focus-visible:ring-0 disabled:opacity-70"
        />
        <div className="flex items-center justify-between gap-2 px-1 pb-1">
          <p className="hidden text-[11px] text-muted-foreground sm:block">
            Enter untuk kirim · Shift+Enter untuk baris baru
          </p>
          <div className="ml-auto flex items-center gap-2">
            {streaming ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void onStop?.()}
              >
                <Square aria-hidden="true" className="size-3.5" />
                Hentikan
              </Button>
            ) : null}
            <Button type="submit" size="sm" disabled={!canSend}>
              <Send aria-hidden="true" className="size-3.5" />
              Kirim
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}
