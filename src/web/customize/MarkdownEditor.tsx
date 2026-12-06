// CodeMirror loads only through this one lazy `import()`, so it stays out of the eager bundle.

import { Suspense, lazy, type ReactNode } from 'react';

interface LazyEditorProps {
  value: string;
  onChange: (next: string) => void;
  theme: 'light' | 'dark';
  readOnly?: boolean;
}

// `languages` fetches each fenced-block grammar on demand, so it does not bloat this chunk.
const LazyEditor = lazy(async () => {
  const [{ default: CodeMirror }, { markdown }, { languages }, { oneDark }] = await Promise.all([
    import('@uiw/react-codemirror'),
    import('@codemirror/lang-markdown'),
    import('@codemirror/language-data'),
    import('@codemirror/theme-one-dark'),
  ]);

  function Editor({ value, onChange, theme, readOnly }: LazyEditorProps) {
    return (
      <CodeMirror
        value={value}
        onChange={onChange}
        readOnly={readOnly}
        extensions={[markdown({ codeLanguages: languages })]}
        theme={theme === 'dark' ? oneDark : 'light'}
        basicSetup={{
          lineNumbers: true,
          highlightActiveLine: true,
          foldGutter: false,
        }}
        height="100%"
      />
    );
  }

  return { default: Editor };
});

export function MarkdownEditor({ fallback, ...props }: LazyEditorProps & { fallback: ReactNode }) {
  return (
    <Suspense fallback={fallback}>
      <LazyEditor {...props} />
    </Suspense>
  );
}
