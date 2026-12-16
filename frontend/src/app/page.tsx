'use client';

import { Authenticator, translations } from '@aws-amplify/ui-react';
import { Amplify } from 'aws-amplify';
import { signOut } from 'aws-amplify/auth';
import { cognitoUserPoolsTokenProvider } from 'aws-amplify/auth/cognito';
import { I18n, sessionStorage } from 'aws-amplify/utils';
import { RegrasSenha } from './regras-senha';
import { useEffect, useState } from 'react';
import { lerConfig, type AppConfig } from '../lib/config';
import { Chat } from './chat';

// Mostra as regras da senha nas telas em que o usuário escolhe uma senha nova.
const componentesLogin = {
  ForceNewPassword: {
    FormFields() {
      return (
        <>
          <Authenticator.ForceNewPassword.FormFields />
          <RegrasSenha />
        </>
      );
    },
  },
  ConfirmResetPassword: {
    Footer() {
      return <RegrasSenha />;
    },
  },
};

export default function Inicio() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    const controle = new AbortController();
    void (async () => {
      try {
        const res = await fetch('/config.json', { cache: 'no-store', signal: controle.signal });
        if (!res.ok) throw new Error('Configuração indisponível.');
        const c = lerConfig(await res.json());
        I18n.putVocabularies(translations);
        I18n.setLanguage('pt');
        Amplify.configure({
          Auth: {
            Cognito: {
              userPoolId: c.userPoolId,
              userPoolClientId: c.userPoolClientId,
              loginWith: { email: true },
            },
          },
        });
        // Tokens só na aba atual (somem ao fechar o navegador).
        cognitoUserPoolsTokenProvider.setKeyValueStorage(sessionStorage);
        setConfig(c);
      } catch (e) {
        if (!controle.signal.aborted) setErro(e instanceof Error ? e.message : 'Falha ao iniciar.');
      }
    })();
    return () => {
      controle.abort();
    };
  }, []);

  return (
    <main>
      <header className="topo">
        <h1>Agente de viagens</h1>
        <p>
          Compra informação com USDC de teste (x402, Base Sepolia) dentro de um teto por tarefa.
        </p>
      </header>
      {erro && (
        <p role="alert" className="erro">
          {erro}
        </p>
      )}
      {!config && !erro && <p>Carregando…</p>}
      {config && (
        <Authenticator hideSignUp components={componentesLogin}>
          {() => (
            <>
              <div className="sair">
                <button className="secundario" onClick={() => void signOut()}>
                  Sair
                </button>
              </div>
              <Chat config={config} />
            </>
          )}
        </Authenticator>
      )}
    </main>
  );
}
