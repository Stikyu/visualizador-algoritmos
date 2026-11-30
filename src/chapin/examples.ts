import type { Language } from './model';

export interface Example {
  readonly id: string;
  readonly title: string;
  readonly lang: Language;
  readonly code: string;
}

/** Ejemplos para el conversor: uno por lenguaje, cada uno con estructuras distintas. */
export const EXAMPLES: readonly Example[] = [
  {
    id: 'maximo-cpp',
    title: 'Máximo de un arreglo',
    lang: 'c',
    code: `#include <iostream>
using namespace std;

int maximo(int v[], int n) {
    int max = v[0];
    for (int i = 1; i < n; i++) {
        if (v[i] > max) {
            max = v[i];
        }
    }
    return max;
}

int main() {
    int datos[] = {4, 9, 2, 7};
    cout << "El máximo es " << maximo(datos, 4) << endl;
    return 0;
}`,
  },
  {
    id: 'menu-c',
    title: 'Menú con switch y do-while',
    lang: 'c',
    code: `#include <stdio.h>

int main() {
    int opcion;
    do {
        printf("1) Sumar  2) Restar  0) Salir\\n");
        scanf("%d", &opcion);
        switch (opcion) {
            case 1:
                printf("Elegiste sumar\\n");
                break;
            case 2:
                printf("Elegiste restar\\n");
                break;
            case 0:
                printf("Chau\\n");
                break;
            default:
                printf("Opción inválida\\n");
        }
    } while (opcion != 0);
    return 0;
}`,
  },
  {
    id: 'burbuja-java',
    title: 'Burbuja',
    lang: 'java',
    code: `public class Burbuja {
    public static void ordenar(int[] a) {
        int n = a.length;
        for (int i = 0; i < n - 1; i++) {
            for (int j = 0; j < n - 1 - i; j++) {
                if (a[j] > a[j + 1]) {
                    int aux = a[j];
                    a[j] = a[j + 1];
                    a[j + 1] = aux;
                }
            }
        }
    }
}`,
  },
  {
    id: 'adivinar-js',
    title: 'Adivinar un número',
    lang: 'js',
    code: `const secreto = Math.floor(Math.random() * 100) + 1
let intento = Number(prompt("Adiviná (1 a 100):"))
let intentos = 1

while (intento !== secreto) {
  if (intento < secreto) {
    alert("Es más grande")
  } else if (intento > secreto) {
    alert("Es más chico")
  }
  intento = Number(prompt("Otra vez:"))
  intentos++
}
alert("¡Bien! Lo lograste en " + intentos + " intentos")`,
  },
  {
    id: 'notas-py',
    title: 'Promedio de notas',
    lang: 'python',
    code: `def promedio(notas):
    total = 0
    for n in notas:
        total += n
    return total / len(notas)

notas = [7, 4, 9, 6]
p = promedio(notas)
if p >= 7:
    print("Promociona")
elif p >= 4:
    print("Aprueba")
else:
    print("Recursa")`,
  },
  {
    id: 'cajero-pseint',
    title: 'Cajero (estilo PSeInt)',
    lang: 'pseudo',
    code: `Algoritmo cajero
    saldo <- 1000
    Repetir
        Escribir "1) Depositar  2) Extraer  3) Salir"
        Leer opcion
        Segun opcion Hacer
            1:
                Leer monto
                saldo <- saldo + monto
            2:
                Leer monto
                Si monto <= saldo Entonces
                    saldo <- saldo - monto
                SiNo
                    Escribir "Saldo insuficiente"
                FinSi
            3:
                Escribir "Hasta luego"
            De Otro Modo:
                Escribir "Opción inválida"
        FinSegun
    Hasta Que opcion = 3
FinAlgoritmo`,
  },
];
