# Segurança das chaves KMS

As duas carteiras são chaves **AWS KMS `ECC_SECG_P256K1`** (`SIGN_VERIFY`). A chave privada nunca sai da KMS;
o código só pede assinaturas.

| Chave | Alias | Quem deve assinar |
|---|---|---|
| Carteira do agente (buyer) | `alias/paulo-antonio-x402-comprador` | Só a role do AgentCore Runtime |
| Gas do facilitador próprio | `alias/paulo-antonio-x402-facilitador` | Só a role da Lambda do seller |

## O que a stack já garante

- As políticas IAM das roles dão `kms:Sign`/`kms:GetPublicKey` **só** na chave certa (teste de infra: nenhuma
  política com `*`).
- O agente só assina depois de validar rede, ativo, destinatário (allowlist), preço anunciado e saldo do teto.

## Ponto de atenção: key policy padrão

As duas chaves foram criadas pela CLI com a **key policy padrão**, que delega à conta inteira
(`"Principal": {"AWS": "arn:aws:iam::<conta>:root"}`, `kms:*`). Na prática, qualquer identidade da conta com
permissão IAM ampla (por exemplo, a role de SSO `AlunoAdmin`) também consegue assinar com elas.

**Na demo** isso foi aceito: a conta é de estudo, as carteiras só têm USDC e ETH de teste na Base Sepolia e o
acesso à conta é por SSO.

**Em produção**, a key policy deve listar só:

1. A role da aplicação (agente ou seller) com `kms:Sign` e `kms:GetPublicKey`.
2. Uma role de administração com permissões de gestão (`kms:Describe*`, `kms:Put*`, `kms:Enable*`,
   `kms:ScheduleKeyDeletion`, ...) e **sem** `kms:Sign`.

Mais: alarme no CloudTrail para `kms:Sign` vindo de qualquer outra identidade, e saldo mínimo nas carteiras
(reabastecer em lotes pequenos).

> Cuidado ao trocar a key policy: uma política errada pode deixar a chave sem administrador. Faça primeiro numa
> chave de teste e mantenha uma role de administração na política.
