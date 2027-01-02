/**
 * Add tab: the Add a show form in two steps, with import and chat opened
 * on request. All of it lives in `components/add/AddShowScreen`, which
 * `/add/form` also renders for prefilled hand-offs.
 */

import React from 'react';

import { AddShowScreen } from '../../components/add/AddShowScreen';
import { emptyShowFormValues } from '@/lib/showForm';

export default function AddTabScreen(): React.JSX.Element {
  const [initialValues] = React.useState(() => emptyShowFormValues());
  return <AddShowScreen variant="tab" initialValues={initialValues} />;
}
