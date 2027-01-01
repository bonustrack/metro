const FINAL = new Set((
  'buy pay purchase send publish delete erase donate transfer withdraw subscribe tweet '
  + 'acheter payer commander envoyer publier supprimer effacer '
  + 'kaufen bezahlen zahlen bestellen senden absenden veroffentlichen loschen spenden uberweisen zahlungspflichtig '
  + 'comprar pagar enviar publicar eliminar borrar donar transferir '
  + 'acquista acquistare compra paga pagare ordina invia inviare pubblica pubblicare elimina eliminare '
  + 'excluir apagar doar encomendar '
  + 'kopen betalen verzenden versturen verstuur publiceren verwijderen doneren'
).split(' '));
const PHRASE = /^(post|reply|order|submit)$|^order (now|and)\b|^post \w|\b(place|submit|confirm|complete|finish) (my |your |the )?(order|payment|purchase|booking)\b|\b(valider|confirmer|finaliser) (la |le |ma |mon )?(commande|paiement|achat)\b|\brealizar (el )?pedido\b/;

const words = (label: string): string[] => label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').split(/[^a-z0-9]+/).filter(Boolean);

export function consequence({ label, final, payment }: { label: string; final: boolean; payment: boolean }): string | null {
  if (payment) return label === '' ? 'Submit a payment form' : label;
  if (!final) return null;
  return label.split(' | ').find((one) => {
    const said = words(one);
    return said.length > 0 && said.length <= 7 && (said.some((word) => FINAL.has(word)) || PHRASE.test(said.join(' ')));
  }) ?? null;
}
