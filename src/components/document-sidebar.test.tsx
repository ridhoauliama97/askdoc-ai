import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DocumentSidebar } from './document-sidebar';

function renderSidebar() {
  return render(
    <DocumentSidebar
      documents={[]}
      selectedId={null}
      onSelect={vi.fn()}
      onUpload={vi.fn()}
    />,
  );
}

describe('DocumentSidebar footer', () => {
  it('shows the portfolio copyright line', () => {
    renderSidebar();

    expect(
      screen.getByText(
        '© 2026 AskDoc-AI (Web Portfolio - RAG & Semantic Search)',
      ),
    ).toBeInTheDocument();
  });

  it('links the GitHub icon to the repository in a new tab', () => {
    renderSidebar();

    const link = screen.getByRole('link', {
      name: 'Buka repositori GitHub AskDoc-AI',
    });

    expect(link).toHaveAttribute(
      'href',
      'https://github.com/ridhoauliama97/askdoc-ai',
    );
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('places the GitHub link below the copyright text', () => {
    const { container } = renderSidebar();
    const footer = container.querySelector('footer');

    expect(footer).not.toBeNull();
    expect(footer).toHaveTextContent(
      '© 2026 AskDoc-AI (Web Portfolio - RAG & Semantic Search)',
    );
    expect(footer?.querySelector('a')).toHaveAttribute(
      'href',
      'https://github.com/ridhoauliama97/askdoc-ai',
    );
  });
});
