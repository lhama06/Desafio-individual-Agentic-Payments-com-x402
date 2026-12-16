import { REGRAS_SENHA } from '../lib/senha';

/** Lista das regras da senha, mostrada ao trocar a senha temporária ou redefinir a senha. */
export function RegrasSenha() {
  return (
    <div className="regras-senha">
      <p>A nova senha precisa ter:</p>
      <ul>
        {REGRAS_SENHA.map((r) => (
          <li key={r.texto}>{r.texto}</li>
        ))}
      </ul>
    </div>
  );
}
