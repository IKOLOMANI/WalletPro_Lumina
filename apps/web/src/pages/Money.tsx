import { useSearchParams } from 'react-router-dom';
import { Tabs } from '@/components/ui';
import { LoansPage } from './Loans';
import { SavingsPage } from './Savings';

type MoneyTab = 'savings' | 'loans';

/**
 * Money: Savings and Loans in one tab (owner decision, docs/design/screens/savings.md).
 * This first version hosts the existing Savings and Loans screens; the Money screen itself is
 * rebuilt from its spec in a later step.
 */
export default function MoneyPage() {
  const [params, setParams] = useSearchParams();
  const tab: MoneyTab = params.get('tab') === 'loans' ? 'loans' : 'savings';
  return (
    <div>
      <h1 className="text-title">Money</h1>
      <div className="mt-3">
        <Tabs
          label="Money"
          value={tab}
          onChange={(t) => setParams(t === 'savings' ? {} : { tab: t }, { replace: true })}
          items={[
            { value: 'savings', label: 'Savings' },
            { value: 'loans', label: 'Loans' },
          ]}
        />
      </div>
      <div className="mt-4" role="tabpanel" aria-label={tab === 'loans' ? 'Loans' : 'Savings'}>
        {tab === 'loans' ? <LoansPage embedded /> : <SavingsPage embedded />}
      </div>
    </div>
  );
}
