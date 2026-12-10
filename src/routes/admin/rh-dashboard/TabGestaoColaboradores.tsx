/**
 * Gestão de Colaboradores
 * Cadastro único do RH/DP.
 *
 * Este componente não cria um segundo cadastro: usa exclusivamente o
 * registro central, que é reutilizado por benefícios, ponto, folha e acessos.
 */
import { RhEmployeeRegistry } from '@/components/RhEmployeeRegistry';

export function TabGestaoColaboradores({ initialEmployeeId }: { initialEmployeeId?: string | null }) {
  return (
    <div className="space-y-4">
      <RhEmployeeRegistry initialEmployeeId={initialEmployeeId} />
    </div>
  );
}
