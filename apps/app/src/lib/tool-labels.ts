function inWords(name: string, breaks: RegExp): string {
  const words = name.replace(breaks, ' ').trim();
  return words === '' ? name : `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
}

export const eventLabel = (name: string): string => inWords(name, /[_\-.:/]+/g);

export const connectorToolLabel = (name: string, title: string | null): string => title ?? inWords(name, /[_-]+/g);
