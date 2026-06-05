import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OrdersPage } from './components/OrdersPage';

// Configure QueryClient
// staleTime: keep data fresh for 30s so we don't re-fetch on focus
// SSE handles live updates, so we don't need aggressive refetching
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime:  30_000,
      retry:      2,
      refetchOnWindowFocus: false, // SSE handles this
    },
  },
});

// CSS variables for light/dark mode
const GlobalStyles = () => (
  <style>{`
    :root {
      --bg:        #ffffff;
      --bg-page:   #f8fafc;
      --border:    #e2e8f0;
      --text:      #0f172a;
      --text-muted:#64748b;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg:        #1e1e2e;
        --bg-page:   #141420;
        --border:    #313145;
        --text:      #cdd6f4;
        --text-muted:#6c7086;
      }
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg-page); color: var(--text); }
    input::placeholder { color: var(--text-muted); }
  `}</style>
);

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <GlobalStyles />
      {/* Pass currentUser from auth context in real app */}
      <OrdersPage currentUser="موظف-١" />
    </QueryClientProvider>
  );
}
