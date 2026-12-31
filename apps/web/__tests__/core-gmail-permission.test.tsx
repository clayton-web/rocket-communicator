// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GrantGmailDraftPermissionButton } from '@/app/core/_components/grant-gmail-draft-permission-button';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('Grant Gmail draft permission button', () => {
  it('POSTs to the existing OAuth start route and returns to /core', () => {
    const submit = vi.fn();
    const originalCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = originalCreate(tag);
      if (tag === 'form') {
        Object.defineProperty(el, 'submit', { value: submit });
      }
      return el;
    });

    render(<GrantGmailDraftPermissionButton />);
    fireEvent.click(screen.getByRole('button', { name: 'Grant Gmail draft permission' }));

    expect(submit).toHaveBeenCalledTimes(1);
    const form = document.body.querySelector('form');
    expect(form?.method.toLowerCase()).toBe('post');
    expect(form?.action).toContain('/api/v1/gmail/oauth/start');
    expect(form?.action).toContain('returnPath=%2Fcore');
  });
});
