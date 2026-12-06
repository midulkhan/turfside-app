-- Expenses were removed from TurfSides (a booking system, not an expense tracker): the table and
-- every row in it go. 047 created it; it stays as it is so the history of migrations is unchanged.
drop table if exists owner_expenses;
