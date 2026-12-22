import type { FinanceType } from '../../db/schema'

export interface FinanceCategory { id: string; label: string; type: FinanceType }
/** Built-in categories. Ids are stored on records and must stay stable; custom categories are not part of this release. */
export const CATEGORIES: readonly FinanceCategory[] = [
  { id: 'salary', label: 'Salary', type: 'income' },
  { id: 'freelance', label: 'Freelance', type: 'income' },
  { id: 'allowance', label: 'Allowance', type: 'income' },
  { id: 'gifts_in', label: 'Gifts', type: 'income' },
  { id: 'interest', label: 'Interest', type: 'income' },
  { id: 'other_income', label: 'Other income', type: 'income' },
  { id: 'food', label: 'Food & dining', type: 'expense' },
  { id: 'groceries', label: 'Groceries', type: 'expense' },
  { id: 'transport', label: 'Transport', type: 'expense' },
  { id: 'rent', label: 'Rent & utilities', type: 'expense' },
  { id: 'shopping', label: 'Shopping', type: 'expense' },
  { id: 'health', label: 'Health', type: 'expense' },
  { id: 'education', label: 'Education', type: 'expense' },
  { id: 'entertainment', label: 'Entertainment', type: 'expense' },
  { id: 'bills', label: 'Bills & subscriptions', type: 'expense' },
  { id: 'travel', label: 'Travel', type: 'expense' },
  { id: 'other_expense', label: 'Other expense', type: 'expense' },
]
export const categoriesOf = (type: FinanceType) => CATEGORIES.filter((c) => c.type === type)
export const categoryById = (id: string | undefined) => CATEGORIES.find((c) => c.id === id)
export const categoryLabel = (id: string | undefined) => categoryById(id)?.label ?? 'Uncategorised'
export const isCategoryFor = (id: string, type: FinanceType) => categoryById(id)?.type === type
