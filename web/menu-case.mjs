// Uppercase navigation keeps the house's dotted lowercase i. Never apply to identity/input values.
export const menuCaps = value => String(value ?? '').toUpperCase().replaceAll('I', 'i');
