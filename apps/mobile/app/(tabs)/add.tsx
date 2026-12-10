/**
 * Add tab: the one-screen Add a show form with the chat bar docked at
 * the bottom. All of it lives in `components/add/AddShowScreen`, which
 * `/add/form` also renders for prefilled hand-offs.
 */

import React from 'react';

import { AddShowScreen } from '../../components/add/AddShowScreen';
import { emptyShowFormValues } from '@/lib/showForm';

export default function AddTabScreen(): React.JSX.Element {
  const [initialValues] = React.useState(() => emptyShowFormValues());
  return <AddShowScreen variant="tab" initialValues={initialValues} />;
}
