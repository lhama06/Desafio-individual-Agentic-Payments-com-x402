import type { Metadata } from 'next';
import '@aws-amplify/ui-react/styles.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'Agente de viagens x402',
  description: 'Demonstração: agente de viagens que compra informação com USDC de teste.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
